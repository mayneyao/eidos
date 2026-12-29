import { randomUUID } from "node:crypto"
import fs from "node:fs/promises"
import http from "node:http"
import path from "node:path"
import { pathToFileURL } from "node:url"
import {
  app,
  BrowserWindow,
  protocol,
  session,
  type PermissionCheckHandlerHandlerDetails,
  type Session,
  type WebContents,
} from "electron"
import { sandboxCsp } from "@eidos.space/plugin-runtime/sandbox"
import type { PluginManifest } from "@eidos.space/plugin-sdk"
import {
  installPluginSessionPermissions,
  shouldAllowPluginFrameNavigation,
  type PluginMicrophoneAuthorization,
  type PluginMicrophoneConfirmRequest,
} from "../../src/main/plugins/plugin-permissions"
import {
  isAllowedPluginMessageOrigin,
  resolvePluginFramePolicy,
  type PluginFramePolicy,
} from "../../src/shared/plugin-frame-policy"

const evidenceDir = process.env.EIDOS_PLUGIN_MIC_SMOKE_DIR
if (!evidenceDir) throw new Error("EIDOS_PLUGIN_MIC_SMOKE_DIR is required")

// Isolated temp userData + synthetic fake audio device ONLY (no fake-ui flag).
app.setPath("userData", path.join(evidenceDir, "user-data"))
app.commandLine.appendSwitch("use-fake-device-for-media-stream")
app.commandLine.appendSwitch("mute-audio")

protocol.registerSchemesAsPrivileged([
  { scheme: "eidos-plugin", privileges: { standard: true, secure: true } },
])

interface PluginFrameSpec {
  resource: string
  url: string
  pluginId: string
  pluginName: string
  hash: string
  spaceId: string
  ownerId: number
  browser?: PluginManifest["browser"]
  microphoneCsp: boolean
  microphoneHeader: boolean
  authorized: boolean
  abortController: AbortController
  html: string
}

interface PermissionCheckLog {
  permission: string
  requestingOrigin: string
  details: unknown
  result: boolean
}

interface PermissionRequestLog {
  permission: string
  details: unknown
  granted: boolean
}

type ConfirmDecision = boolean | "remember"

interface ConfirmLog {
  pluginId: string
  pluginName: string
  spaceName: string
  abortedAtStart: boolean
  decision: ConfirmDecision
}

interface RememberLog {
  spaceId: string
  pluginId: string
  hash: string
  ticket: string
}

interface FrameNavLog {
  url: string
  isMainFrame: boolean
  frameUrl: string | null
  allowed: boolean
}

interface TestOutcome {
  name: string
  passed: boolean
  detail: Record<string, unknown>
  error?: string
}

const PLUGIN_HTML_TEMPLATE = (label: string) => `<!doctype html>
<html><head><meta charset="utf-8"><title>${label}</title></head><body><script>
(() => {
  const streams = [];
  const errObj = (e) => ({ ok: false, errorName: e?.name || "Error", errorMessage: String(e?.message || e) });
  async function run(action, p) {
    if (action === "env") {
      const fp = document.featurePolicy || document.permissionsPolicy;
      let parentAccessError = null, storageOk = false;
      try { void window.parent.document.title; } catch (e) { parentAccessError = e?.name || String(e); }
      try { localStorage.setItem("p", "1"); storageOk = localStorage.getItem("p") === "1"; localStorage.removeItem("p"); } catch {}
      return {
        href: location.href, origin: window.origin, isSecureContext: window.isSecureContext,
        visibilityState: document.visibilityState,
        featureMic: fp?.allowsFeature ? fp.allowsFeature("microphone") : null,
        featureCam: fp?.allowsFeature ? fp.allowsFeature("camera") : null,
        parentAccessError, storageOk,
      };
    }
    if (action === "storageWrite") { localStorage.setItem(p.key, p.value); return { ok: true }; }
    if (action === "storageRead") return { value: localStorage.getItem(p.key) };
    if (action === "navigate") { location.href = p.url; return { requested: p.url }; }
    if (action === "enumerateDevices") {
      const ds = await navigator.mediaDevices.enumerateDevices();
      return { ok: true, devices: ds.map((d) => ({ kind: d.kind, label: d.label, hasDeviceId: Boolean(d.deviceId) })) };
    }
    if (action === "permissionsQueryMic") {
      try { return { ok: true, state: (await navigator.permissions.query({ name: "microphone" })).state }; }
      catch (e) { return errObj(e); }
    }
    if (action === "getUserMedia") {
      try {
        const stream = await navigator.mediaDevices.getUserMedia(p.constraints);
        const tracks = stream.getTracks();
        const streamIndex = streams.push(stream) - 1;
        const out = {
          ok: true, streamIndex, active: stream.active,
          tracks: tracks.map((t) => ({ kind: t.kind, label: t.label, readyState: t.readyState })),
        };
        if (p.autoStop) { for (const t of tracks) t.stop(); out.afterStopStates = tracks.map((t) => t.readyState); }
        return out;
      } catch (e) { return errObj(e); }
    }
    if (action === "recordAudio") {
      let stream;
      try { stream = await navigator.mediaDevices.getUserMedia(p.constraints || { audio: true }); }
      catch (e) { return errObj(e); }
      const initialStates = stream.getAudioTracks().map((t) => ({ kind: t.kind, readyState: t.readyState, label: t.label }));
      const mime = ["audio/webm;codecs=opus", "audio/webm", "audio/ogg;codecs=opus"].find((t) => MediaRecorder.isTypeSupported?.(t)) || "";
      const rec = mime ? new MediaRecorder(stream, { mimeType: mime }) : new MediaRecorder(stream);
      const chunks = [];
      rec.addEventListener("dataavailable", (e) => { if (e.data?.size > 0) chunks.push(e.data); });
      const stopped = new Promise((res, rej) => {
        rec.addEventListener("stop", () => res(true), { once: true });
        rec.addEventListener("error", (e) => rej(e.error || new Error("MediaRecorder error")), { once: true });
      });
      rec.start(100);
      await new Promise((r) => setTimeout(r, p.durationMs || 350));
      rec.stop();
      await stopped;
      const blob = new Blob(chunks, { type: rec.mimeType || mime || "audio/webm" });
      const buf = await blob.arrayBuffer();
      const headerHex = Array.from(new Uint8Array(buf).slice(0, 8)).map((b) => b.toString(16).padStart(2, "0")).join("");
      let playbackOk = false, playbackError = null;
      try {
        const url = URL.createObjectURL(blob);
        const audio = Object.assign(document.createElement("audio"), { muted: true, preload: "auto", src: url });
        document.body.appendChild(audio);
        await new Promise((res, rej) => {
          const t = setTimeout(() => rej(new Error("audio load timeout")), 3000);
          audio.addEventListener("loadeddata", () => { clearTimeout(t); res(true); }, { once: true });
          audio.addEventListener("error", () => { clearTimeout(t); rej(new Error("audio error " + audio.error?.code)); }, { once: true });
        });
        playbackOk = true;
        URL.revokeObjectURL(url);
        audio.remove();
      } catch (e) { playbackError = String(e?.message || e); }
      for (const t of stream.getTracks()) t.stop();
      return {
        ok: true, initialStates, mimeType: rec.mimeType || mime,
        chunkCount: chunks.length, blobSize: blob.size, byteLength: buf.byteLength, headerHex,
        playbackOk, playbackError, afterStopStates: stream.getTracks().map((t) => t.readyState),
      };
    }
    if (action === "stopStream" || action === "streamStatus") {
      const s = streams[p.streamIndex];
      if (!s) return { ok: false };
      if (action === "stopStream") for (const t of s.getTracks()) t.stop();
      return { ok: true, active: s.active, states: s.getTracks().map((t) => t.readyState) };
    }
    if (action === "getDisplayMedia") {
      try {
        const s = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: false });
        for (const t of s.getTracks()) t.stop();
        return { ok: true };
      } catch (e) { return errObj(e); }
    }
    if (action === "nestedIframeTest") {
      return await new Promise((resolve) => {
        const cspViolations = [];
        const onV = (e) => cspViolations.push({ directive: e.violatedDirective, blockedURI: e.blockedURI });
        window.addEventListener("securitypolicyviolation", onV);
        const f = document.createElement("iframe");
        f.src = p.url;
        f.setAttribute("allow", "microphone");
        const done = () => { window.removeEventListener("securitypolicyviolation", onV); f.remove(); resolve({ cspViolations }); };
        f.onload = () => setTimeout(done, 120);
        f.onerror = done;
        document.body.appendChild(f);
        setTimeout(done, 600);
      });
    }
    throw new Error("Unknown action: " + action);
  }
  window.addEventListener("message", async (e) => {
    if (e.data?.channel !== "mic-smoke-rpc") return;
    try {
      const result = await run(e.data.action, e.data.payload || {});
      window.parent.postMessage({ channel: "mic-smoke-rpc-reply", id: e.data.id, ok: true, result }, "*");
    } catch (err) {
      window.parent.postMessage({ channel: "mic-smoke-rpc-reply", id: e.data.id, ok: false, error: String(err?.message || err) }, "*");
    }
  });
  window.parent.postMessage({ channel: "mic-smoke-ready", href: location.href, origin: window.origin }, "*");
})();
</script></body></html>`

const WORKBENCH_HTML = `<!doctype html>
<html><head><meta charset="utf-8"><title>Workbench Smoke</title></head><body><div id="mount"></div><script>
(() => {
  const frames = new Map(), pending = new Map(), ready = new Map();
  let seq = 0;
  window.addEventListener("message", (e) => {
    const d = e.data;
    if (!d) return;
    if (d.channel === "mic-smoke-ready") {
      for (const [id, entry] of frames.entries()) {
        if (entry.iframe.contentWindow === e.source) {
          entry.readyEventOrigin = e.origin;
          const w = ready.get(id);
          if (w) { ready.delete(id); w({ payload: d, eventOrigin: e.origin }); }
        }
      }
    } else if (d.channel === "mic-smoke-rpc-reply") {
      const w = pending.get(d.id);
      if (w) { pending.delete(d.id); w({ msg: d, eventOrigin: e.origin }); }
    }
  });
  window.__smokeHost = {
    async mountFrame({ id, url, sandbox, allow, displayNone, postMessageTargetOrigin, expectedOrigin, timeoutMs }) {
      const iframe = document.createElement("iframe");
      iframe.id = id;
      iframe.style.width = "320px";
      iframe.style.height = "200px";
      if (displayNone) iframe.style.display = "none";
      if (sandbox != null) iframe.setAttribute("sandbox", sandbox);
      if (allow != null) iframe.setAttribute("allow", allow);
      const wait = new Promise((res, rej) => {
        const t = setTimeout(() => { ready.delete(id); rej(new Error("Ready timeout: " + id)); }, timeoutMs || 5000);
        ready.set(id, (info) => { clearTimeout(t); res(info); });
      });
      frames.set(id, {
        iframe,
        postMessageTargetOrigin: postMessageTargetOrigin ?? "*",
        expectedOrigin: expectedOrigin ?? null,
        readyEventOrigin: null,
        lastReplyEventOrigin: null,
      });
      iframe.src = url;
      document.getElementById("mount").appendChild(iframe);
      const info = await wait;
      return { mounted: true, readyPayload: info.payload, readyEventOrigin: info.eventOrigin };
    },
    async callFrame(id, action, payload = {}, opts = {}) {
      const entry = frames.get(id);
      if (!entry) throw new Error("Frame not mounted: " + id);
      const rpcId = "rpc-" + (++seq);
      const targetOrigin = opts.targetOrigin !== undefined ? opts.targetOrigin : entry.postMessageTargetOrigin;
      const info = await new Promise((res, rej) => {
        const t = setTimeout(() => { pending.delete(rpcId); rej(new Error("RPC timeout: " + action)); }, opts.timeoutMs || 10000);
        pending.set(rpcId, (v) => { clearTimeout(t); res(v); });
        entry.iframe.contentWindow.postMessage({ channel: "mic-smoke-rpc", id: rpcId, action, payload }, targetOrigin);
      });
      entry.lastReplyEventOrigin = info.eventOrigin;
      if (entry.expectedOrigin !== null && info.eventOrigin !== entry.expectedOrigin) {
        throw new Error("Origin mismatch: " + info.eventOrigin + " !== " + entry.expectedOrigin);
      }
      if (!info.msg.ok) throw new Error("Frame RPC error: " + info.msg.error);
      return info.msg.result;
    },
    getFrameMeta(id) {
      const e = frames.get(id);
      return e ? { readyEventOrigin: e.readyEventOrigin, lastReplyEventOrigin: e.lastReplyEventOrigin } : null;
    },
    unmountFrame(id) {
      const e = frames.get(id);
      if (!e) return false;
      e.iframe.remove();
      frames.delete(id);
      return true;
    },
    unmountAll() { for (const e of frames.values()) e.iframe.remove(); frames.clear(); },
  };
})();
</script></body></html>`

const MAIN_FRAME_PROBE_JS = `(async () => {
  const devices = await navigator.mediaDevices.enumerateDevices();
  let permState = null;
  try { permState = (await navigator.permissions.query({ name: "microphone" })).state; } catch (e) { permState = "err:" + e; }
  let gum;
  try {
    const s = await navigator.mediaDevices.getUserMedia({ audio: true });
    const labels = s.getAudioTracks().map((t) => t.label);
    for (const t of s.getTracks()) t.stop();
    gum = { ok: true, labels };
  } catch (e) { gum = { ok: false, errorName: e?.name, errorMessage: String(e?.message || e) }; }
  return {
    origin: window.origin,
    href: location.href,
    devicesBeforeLabels: devices.map((d) => ({ kind: d.kind, label: d.label })),
    permState,
    gum,
  };
})()`

function cloneSafe(value: unknown): unknown {
  try {
    return JSON.parse(
      JSON.stringify(value, (_k, v) => (typeof v === "bigint" ? String(v) : v))
    )
  } catch {
    return String(value)
  }
}

async function run(): Promise<void> {
  const failures: string[] = []
  const tests: TestOutcome[] = []
  const observations: Record<string, unknown> = {
    electronVersion: process.versions.electron,
    chromiumVersion: process.versions.chrome,
    platform: process.platform,
  }
  const checkLogs: PermissionCheckLog[] = []
  const requestLogs: PermissionRequestLog[] = []
  const confirmLogs: ConfirmLog[] = []
  const rememberLogs: RememberLog[] = []
  const navLogs: FrameNavLog[] = []
  const framesByResource = new Map<string, PluginFrameSpec>()
  const rememberedApprovals = new Map<string, string>()
  const approvalKey = (spaceId: string, pluginId: string) =>
    `${spaceId}\0${pluginId}`
  let activeSpace = { id: "space-smoke-1", name: "Smoke Test Space" }
  let confirmDecision: (
    req: PluginMicrophoneConfirmRequest
  ) => Promise<ConfirmDecision> = async () => true

  // Prepare both packaged file://.../dist/index.html and dev http://127.0.0.1:<port>/
  const distDir = path.join(evidenceDir, "dist")
  await fs.mkdir(distDir, { recursive: true })
  const distIndexPath = path.join(distDir, "index.html")
  await fs.writeFile(distIndexPath, WORKBENCH_HTML, "utf8")

  const server = http.createServer((_req, res) => {
    res.writeHead(200, { "content-type": "text/html; charset=utf-8" })
    res.end(WORKBENCH_HTML)
  })
  let devServerUrl: string | undefined
  try {
    await new Promise<void>((res, rej) => {
      server.once("error", rej)
      server.listen(0, "127.0.0.1", () => res())
    })
    const addr = server.address()
    if (addr && typeof addr !== "string")
      devServerUrl = `http://127.0.0.1:${addr.port}`
  } catch {
    devServerUrl = undefined
  }

  // Real eidos-plugin protocol handler mirroring plugin-ipc.ts headers + sandboxCsp.
  protocol.handle("eidos-plugin", (request) => {
    let spec: PluginFrameSpec | undefined
    try {
      const u = new URL(request.url)
      if (u.protocol === "eidos-plugin:" && u.pathname === "/index.html") {
        spec = framesByResource.get(u.hostname)
      }
    } catch {
      spec = undefined
    }
    const allowMic = !!spec?.microphoneHeader
    return new Response(spec?.html ?? "Plugin instance is closed", {
      status: spec ? 200 : 404,
      headers: {
        "content-type": "text/html; charset=utf-8",
        "content-security-policy": spec
          ? sandboxCsp(spec.browser, false, spec.microphoneCsp)
          : sandboxCsp(),
        "permissions-policy": allowMic
          ? "camera=(), microphone=(self), display-capture=(), geolocation=(), usb=(), serial=(), bluetooth=()"
          : "camera=(), microphone=(), display-capture=(), geolocation=(), usb=(), serial=(), bluetooth=()",
        "cache-control": "no-store",
        "x-content-type-options": "nosniff",
        "referrer-policy": "no-referrer",
      },
    })
  })

  // Transparent spy wrapping session.defaultSession around REAL handlers.
  const realSession = session.defaultSession
  const spySession: Pick<
    Session,
    "setPermissionCheckHandler" | "setPermissionRequestHandler"
  > = {
    setPermissionCheckHandler(handler) {
      if (!handler) return realSession.setPermissionCheckHandler(null)
      realSession.setPermissionCheckHandler((wc, perm, origin, details) => {
        const result = handler(
          wc,
          perm,
          origin,
          details as PermissionCheckHandlerHandlerDetails
        )
        checkLogs.push({
          permission: perm,
          requestingOrigin: origin,
          details: cloneSafe(details),
          result,
        })
        return result
      })
    },
    setPermissionRequestHandler(handler) {
      if (!handler) return realSession.setPermissionRequestHandler(null)
      realSession.setPermissionRequestHandler((wc, perm, cb, details) => {
        handler(
          wc,
          perm,
          (granted) => {
            requestLogs.push({
              permission: perm,
              details: cloneSafe(details),
              granted,
            })
            cb(granted)
          },
          details
        )
      })
    },
  }

  let workbenchWin: BrowserWindow | null = null
  const canLoadPluginFrame = (ownerId: number, url: string): boolean => {
    try {
      const spec = framesByResource.get(new URL(url).hostname)
      return (
        !!spec &&
        spec.ownerId === ownerId &&
        !spec.abortController.signal.aborted
      )
    } catch {
      return false
    }
  }

  const installPermissions = (packagedMode: boolean) =>
    installPluginSessionPermissions({
      session: spySession,
      controller: {
        sessionFor: (wc: WebContents) =>
          workbenchWin && wc === workbenchWin.webContents
            ? { canonical: activeSpace }
            : undefined,
        isWorkbenchWebContents: (wc: WebContents) =>
          !!workbenchWin &&
          !workbenchWin.isDestroyed() &&
          wc === workbenchWin.webContents,
      },
      async authorizeMicrophoneAccess(
        owner,
        requestingUrl,
        activeSpaceId
      ): Promise<PluginMicrophoneAuthorization | null> {
        if (!workbenchWin || owner !== workbenchWin.webContents.id) return null
        if (activeSpaceId !== activeSpace.id) return null
        try {
          const spec = framesByResource.get(new URL(requestingUrl).hostname)
          if (
            !spec ||
            !spec.authorized ||
            spec.spaceId !== activeSpaceId ||
            spec.abortController.signal.aborted
          )
            return null
          return {
            ticket: `ticket-${spec.resource}`,
            pluginId: spec.pluginId,
            pluginName: spec.pluginName,
            hash: spec.hash,
            spaceId: spec.spaceId,
            signal: spec.abortController.signal,
          }
        } catch {
          return null
        }
      },
      async isMicrophoneRemembered(auth: PluginMicrophoneAuthorization) {
        return (
          rememberedApprovals.get(approvalKey(auth.spaceId, auth.pluginId)) ===
          auth.hash
        )
      },
      async rememberMicrophone(auth: PluginMicrophoneAuthorization) {
        rememberedApprovals.set(
          approvalKey(auth.spaceId, auth.pluginId),
          auth.hash
        )
        rememberLogs.push({
          spaceId: auth.spaceId,
          pluginId: auth.pluginId,
          hash: auth.hash,
          ticket: auth.ticket,
        })
      },
      async confirmMicrophone(req) {
        const abortedAtStart = req.signal.aborted
        const decision = await confirmDecision(req)
        confirmLogs.push({
          pluginId: req.pluginId,
          pluginName: req.pluginName,
          spaceName: req.spaceName,
          abortedAtStart,
          decision,
        })
        return decision
      },
      devServerUrl: packagedMode ? undefined : devServerUrl,
      rendererDistDir: distDir,
      isPackaged: packagedMode,
    })

  let uninstallPermissions = installPermissions(true)

  workbenchWin = new BrowserWindow({
    show: false,
    width: 900,
    height: 700,
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  })

  // Real will-frame-navigate gate matching window-controller.ts.
  workbenchWin.webContents.on("will-frame-navigate", (event) => {
    let frameUrl: string | null = null
    try {
      frameUrl = event.frame?.url ?? null
    } catch {
      frameUrl = null
    }
    const allowed = shouldAllowPluginFrameNavigation(
      workbenchWin!.webContents.mainFrame,
      event,
      workbenchWin!.webContents.id,
      canLoadPluginFrame
    )
    navLogs.push({
      url: event.url,
      isMainFrame: event.isMainFrame,
      frameUrl,
      allowed,
    })
    if (!allowed) event.preventDefault()
  })

  const registerFrame = (opts: {
    pluginId: string
    pluginName: string
    hash?: string
    spaceId?: string
    browser?: PluginManifest["browser"]
    microphoneCsp?: boolean
    microphoneHeader?: boolean
    authorized?: boolean
    ownerId?: number
  }): PluginFrameSpec => {
    const resource = randomUUID()
    const spec: PluginFrameSpec = {
      resource,
      url: `eidos-plugin://${resource}/index.html`,
      pluginId: opts.pluginId,
      pluginName: opts.pluginName,
      hash: opts.hash ?? `hash-${opts.pluginId}`,
      spaceId: opts.spaceId ?? activeSpace.id,
      ownerId: opts.ownerId ?? workbenchWin!.webContents.id,
      browser: opts.browser,
      microphoneCsp: opts.microphoneCsp ?? true,
      microphoneHeader: opts.microphoneHeader ?? true,
      authorized: opts.authorized ?? true,
      abortController: new AbortController(),
      html: PLUGIN_HTML_TEMPLATE(opts.pluginName),
    }
    framesByResource.set(resource, spec)
    return spec
  }

  const exec = (code: string) =>
    workbenchWin!.webContents.executeJavaScript(code)

  const mountPolicyFrame = async (
    id: string,
    url: string,
    microphone: boolean,
    opts: {
      displayNone?: boolean
      sandboxOverride?: string
      allowOverride?: string
      expectOpaqueOrigin?: boolean
      timeoutMs?: number
    } = {}
  ): Promise<{
    policy: PluginFramePolicy
    mountResult: {
      mounted: boolean
      readyPayload: unknown
      readyEventOrigin: string
    }
  }> => {
    const policy = resolvePluginFramePolicy({
      url,
      ...(microphone ? { microphone: true as const } : {}),
    })
    const isOpaque =
      opts.expectOpaqueOrigin === true ||
      (opts.sandboxOverride !== undefined &&
        !opts.sandboxOverride.includes("allow-same-origin"))
    const mountResult = await exec(
      `window.__smokeHost.mountFrame(${JSON.stringify({
        id,
        url,
        sandbox: opts.sandboxOverride ?? policy.sandbox,
        allow: opts.allowOverride ?? policy.allow,
        displayNone: opts.displayNone,
        postMessageTargetOrigin: isOpaque
          ? "*"
          : policy.postMessageTargetOrigin,
        expectedOrigin: isOpaque ? null : policy.origin,
        timeoutMs: opts.timeoutMs,
      })})`
    )
    return { policy, mountResult }
  }

  const callFrame = (
    id: string,
    action: string,
    payload: Record<string, unknown> = {},
    opts: { targetOrigin?: string; timeoutMs?: number } = {}
  ) =>
    exec(
      `window.__smokeHost.callFrame(${JSON.stringify(id)}, ${JSON.stringify(action)}, ${JSON.stringify(payload)}, ${JSON.stringify(opts)})`
    )

  const getFrameMeta = (id: string) =>
    exec(`window.__smokeHost.getFrameMeta(${JSON.stringify(id)})`)
  const unmountFrame = (id: string) =>
    exec(`window.__smokeHost.unmountFrame(${JSON.stringify(id)})`)
  const unmountAll = () => exec(`window.__smokeHost.unmountAll()`)
  const clearLogs = () => {
    checkLogs.length = 0
    requestLogs.length = 0
    confirmLogs.length = 0
    rememberLogs.length = 0
  }
  const record = (
    name: string,
    passed: boolean,
    detail: Record<string, unknown>,
    error?: string
  ) => {
    tests.push({ name, passed, detail, ...(error ? { error } : {}) })
    if (!passed) failures.push(`${name}: ${error ?? "assertion failed"}`)
  }

  try {
    await workbenchWin.loadURL(pathToFileURL(distIndexPath).toString())

    // 1. Hidden window blocked by foreground guard (real unmodified BrowserWindow)
    const hiddenSpec = registerFrame({
      pluginId: "smoke.hidden",
      pluginName: "Hidden",
      browser: { microphone: true },
    })
    await mountPolicyFrame("hidden", hiddenSpec.url, true)
    clearLogs()
    const hiddenGum = await callFrame("hidden", "getUserMedia", {
      constraints: { audio: true },
      autoStop: true,
    })
    record(
      "hidden-window-blocked-by-foreground-guard",
      !hiddenGum.ok &&
        requestLogs.length >= 1 &&
        requestLogs.every((r) => !r.granted) &&
        confirmLogs.length === 0,
      {
        isVisible: workbenchWin.isVisible(),
        isFocused: workbenchWin.isFocused(),
        hiddenGum,
        requestLogs: [...requestLogs],
      }
    )
    await unmountAll()

    // Keep test window hidden on desktop while exercising foreground code paths.
    workbenchWin.isVisible = () => true
    workbenchWin.isFocused = () => true

    // 2. CSS display:none iframe blocked without consent
    const dispNoneSpec = registerFrame({
      pluginId: "smoke.display-none",
      pluginName: "Display None",
      browser: { microphone: true },
    })
    await mountPolicyFrame("disp-none", dispNoneSpec.url, true, {
      displayNone: true,
    })
    const dispNoneVis =
      workbenchWin.webContents.mainFrame.frames.find(
        (f) => f.url === dispNoneSpec.url
      )?.visibilityState ?? null
    clearLogs()
    const dispNoneGum = await callFrame("disp-none", "getUserMedia", {
      constraints: { audio: true },
      autoStop: true,
    })
    record(
      "display-none-iframe-blocked-without-consent",
      dispNoneVis === "hidden" &&
        !dispNoneGum.ok &&
        confirmLogs.length === 0 &&
        requestLogs.length === 1 &&
        !requestLogs[0].granted,
      { dispNoneVis, dispNoneGum, requestLogs: [...requestLogs] }
    )
    await unmountAll()

    // 3. Packaged main-frame file:/// permission check & getUserMedia
    clearLogs()
    const mainFileRes = await exec(MAIN_FRAME_PROBE_JS)
    const mainFileCheckLogs = [...checkLogs]
    const fileTripleSlashOk = mainFileCheckLogs.some(
      (c) =>
        c.permission === "media" &&
        c.requestingOrigin === "file:///" &&
        (c.details as { mediaType?: string; isMainFrame?: boolean })
          ?.mediaType === "audio" &&
        (c.details as { isMainFrame?: boolean })?.isMainFrame === true &&
        c.result === true
    )
    observations.mainFrameFileProbe = {
      result: mainFileRes,
      checkLogs: mainFileCheckLogs,
    }
    record(
      "packaged-main-file-triple-slash-permission-check",
      mainFileRes.permState === "granted" &&
        mainFileRes.devicesBeforeLabels.some(
          (d: { kind: string; label: string }) =>
            d.kind === "audioinput" && d.label.length > 0
        ) &&
        mainFileRes.gum?.ok === true &&
        fileTripleSlashOk &&
        confirmLogs.length === 0,
      { mainFileRes, fileTripleSlashOk, confirmCount: confirmLogs.length }
    )

    // Probe allow="microphone 'self'" mismatch (prompts then fails with NotAllowedError)
    const allowSelfSpec = registerFrame({
      pluginId: "smoke.allow-self",
      pluginName: "Allow Self",
      browser: { microphone: true },
    })
    await mountPolicyFrame("allow-self", allowSelfSpec.url, true, {
      allowOverride:
        "fullscreen; camera 'none'; microphone 'self'; geolocation 'none'",
    })
    clearLogs()
    confirmDecision = async () => true
    const allowSelfGum = await callFrame("allow-self", "getUserMedia", {
      constraints: { audio: true },
      autoStop: true,
    })
    observations.allowMicrophoneSelfOnFile = {
      gum: allowSelfGum,
      confirmCount: confirmLogs.length,
    }
    await unmountAll()

    // 4. Primary authorized plugin A: will-frame-navigate + postMessage origin + audio MediaRecorder
    const pluginA = registerFrame({
      pluginId: "smoke.voice-diary-a",
      pluginName: "Voice Diary A",
      browser: { microphone: true },
    })
    navLogs.length = 0
    const { policy: policyA, mountResult: mountA } = await mountPolicyFrame(
      "plugin-a",
      pluginA.url,
      true
    )
    const initialLoadNav = navLogs.find(
      (n) => n.url === pluginA.url && !n.isMainFrame
    )

    // 4a. will-frame-navigate gate: permits initial load, denies guest re-navigation & unowned frame
    const otherValidSpec = registerFrame({
      pluginId: "smoke.other-target",
      pluginName: "Other Target",
      browser: { microphone: true },
    })
    const unownedSpec = registerFrame({
      pluginId: "smoke.unowned",
      pluginName: "Unowned",
      browser: { microphone: true },
      ownerId: workbenchWin.webContents.id + 999,
    })
    navLogs.length = 0
    await callFrame("plugin-a", "navigate", { url: otherValidSpec.url })
    await callFrame("plugin-a", "navigate", { url: "https://example.com/" })
    await new Promise((r) => setTimeout(r, 150))
    const guestNavEvents = [...navLogs]
    const hrefAfterGuestNav = (await callFrame("plugin-a", "env")).href

    navLogs.length = 0
    let unownedBlocked = false
    try {
      await mountPolicyFrame("unowned", unownedSpec.url, true, {
        timeoutMs: 500,
      })
    } catch {
      unownedBlocked = true
    }
    const unownedNavEvents = [...navLogs]
    await unmountFrame("unowned")

    record(
      "will-frame-navigate-permits-initial-and-blocks-guest-or-unowned-navigation",
      initialLoadNav?.allowed === true &&
        guestNavEvents.some(
          (n) => n.url === otherValidSpec.url && !n.allowed
        ) &&
        guestNavEvents.some(
          (n) => n.url === "https://example.com/" && !n.allowed
        ) &&
        hrefAfterGuestNav === pluginA.url &&
        unownedBlocked &&
        unownedNavEvents.some((n) => n.url === unownedSpec.url && !n.allowed),
      {
        initialLoadNav,
        guestNavEvents,
        hrefAfterGuestNav,
        unownedBlocked,
        unownedNavEvents,
      }
    )

    // 4b. postMessage targetOrigin + event.origin for eidos-plugin://<uuid>
    const envA = await callFrame("plugin-a", "env")
    const metaA = await getFrameMeta("plugin-a")
    let wrongOriginRejected = false
    try {
      await callFrame(
        "plugin-a",
        "env",
        {},
        { targetOrigin: `eidos-plugin://${randomUUID()}`, timeoutMs: 400 }
      )
    } catch (e) {
      wrongOriginRejected = e instanceof Error && e.message.includes("timeout")
    }
    record(
      "postMessage-targetOrigin-and-eventOrigin-for-plugin-uuid",
      policyA.allow.includes("microphone 'src'") &&
        policyA.sandbox === "allow-scripts allow-same-origin" &&
        policyA.origin === `eidos-plugin://${pluginA.resource}` &&
        policyA.postMessageTargetOrigin ===
          `eidos-plugin://${pluginA.resource}` &&
        isAllowedPluginMessageOrigin(policyA, mountA.readyEventOrigin) &&
        isAllowedPluginMessageOrigin(policyA, metaA.lastReplyEventOrigin) &&
        wrongOriginRejected,
      { policyA, metaA, wrongOriginRejected }
    )

    // 5. enumerateDevices before consent + permissions.query observation
    clearLogs()
    const devsBefore = await callFrame("plugin-a", "enumerateDevices")
    const permQueryBefore = await callFrame("plugin-a", "permissionsQueryMic")
    observations.permQueryBeforeConsent = permQueryBefore
    record(
      "enumerateDevices-no-label-leak-before-consent",
      devsBefore.ok &&
        devsBefore.devices.every(
          (d: { label: string; hasDeviceId: boolean }) =>
            d.label === "" && !d.hasDeviceId
        ),
      { devsBefore, permQueryBefore }
    )

    // 6. Successful audio getUserMedia + MediaRecorder + blob playback under sandboxCsp
    clearLogs()
    confirmDecision = async () => true
    const recRes = await callFrame("plugin-a", "recordAudio", {
      constraints: { audio: true },
      durationMs: 350,
    })
    record(
      "successful-audio-getUserMedia-and-MediaRecorder",
      envA.isSecureContext === true &&
        envA.origin === `eidos-plugin://${pluginA.resource}` &&
        envA.parentAccessError === "SecurityError" &&
        recRes.ok === true &&
        recRes.initialStates[0]?.kind === "audio" &&
        recRes.initialStates[0]?.readyState === "live" &&
        recRes.chunkCount > 0 &&
        recRes.blobSize > 0 &&
        recRes.playbackOk === true &&
        recRes.afterStopStates.every((s: string) => s === "ended") &&
        confirmLogs.length === 1 &&
        requestLogs.some((r) => r.permission === "media" && r.granted),
      {
        envA,
        recRes,
        confirmLogs: [...confirmLogs],
        requestLogs: [...requestLogs],
      }
    )

    // 7. Allow once still prompts every time and never persists remember
    clearLogs()
    confirmDecision = async () => true
    const secondGum = await callFrame("plugin-a", "getUserMedia", {
      constraints: { audio: true },
      autoStop: true,
    })
    record(
      "per-request-consent-not-cached-across-calls",
      secondGum.ok === true &&
        confirmLogs.length === 1 &&
        requestLogs.length === 1 &&
        rememberLogs.length === 0 &&
        !rememberedApprovals.has(
          approvalKey(pluginA.spaceId, pluginA.pluginId)
        ),
      {
        secondGum,
        confirmCount: confirmLogs.length,
        requestCount: requestLogs.length,
        rememberCount: rememberLogs.length,
      }
    )

    // 8. Denied consent
    const deniedSpec = registerFrame({
      pluginId: "smoke.denied",
      pluginName: "Denied",
      browser: { microphone: true },
    })
    await mountPolicyFrame("denied", deniedSpec.url, true)
    clearLogs()
    confirmDecision = async () => false
    const deniedRes = await callFrame("denied", "getUserMedia", {
      constraints: { audio: true },
      autoStop: true,
    })
    record(
      "denied-consent-rejects-getUserMedia",
      !deniedRes.ok &&
        deniedRes.errorName === "NotAllowedError" &&
        confirmLogs.length === 1 &&
        !confirmLogs[0].decision &&
        requestLogs.length === 1 &&
        !requestLogs[0].granted,
      { deniedRes, confirmLogs: [...confirmLogs] }
    )
    await unmountFrame("denied")

    // 9. Opaque frames (CSP-opaque AND iframe-opaque)
    const cspOpaqueSpec = registerFrame({
      pluginId: "smoke.csp-opaque",
      pluginName: "CSP Opaque",
      browser: { microphone: true },
      microphoneCsp: false,
    })
    await mountPolicyFrame("csp-opaque", cspOpaqueSpec.url, true, {
      expectOpaqueOrigin: true,
    })
    const envCspOpaque = await callFrame("csp-opaque", "env")
    clearLogs()
    confirmDecision = async () => true
    const cspOpaqueGum = await callFrame("csp-opaque", "getUserMedia", {
      constraints: { audio: true },
      autoStop: true,
    })
    record(
      "opaque-frame-csp-sandbox-blocks-microphone",
      envCspOpaque.origin === "null" &&
        !cspOpaqueGum.ok &&
        confirmLogs.length === 0,
      {
        origin: envCspOpaque.origin,
        cspOpaqueGum,
        requestCount: requestLogs.length,
      }
    )
    await unmountFrame("csp-opaque")

    const iframeOpaqueSpec = registerFrame({
      pluginId: "smoke.iframe-opaque",
      pluginName: "Iframe Opaque",
      browser: { microphone: true },
    })
    await mountPolicyFrame("iframe-opaque", iframeOpaqueSpec.url, true, {
      sandboxOverride: "allow-scripts",
    })
    const envIframeOpaque = await callFrame("iframe-opaque", "env")
    clearLogs()
    confirmDecision = async () => true
    const iframeOpaqueGum = await callFrame("iframe-opaque", "getUserMedia", {
      constraints: { audio: true },
      autoStop: true,
    })
    record(
      "opaque-frame-iframe-sandbox-blocks-microphone",
      envIframeOpaque.origin === "null" &&
        !iframeOpaqueGum.ok &&
        confirmLogs.length === 0,
      {
        origin: envIframeOpaque.origin,
        iframeOpaqueGum,
        requestCount: requestLogs.length,
      }
    )
    await unmountFrame("iframe-opaque")

    // 10. Camera, audio+video, and display-capture rejected (normal + permissive iframe allow)
    const camDefSpec = registerFrame({
      pluginId: "smoke.cam-defense",
      pluginName: "Cam Defense",
      browser: { microphone: true },
    })
    await mountPolicyFrame("cam-def", camDefSpec.url, true, {
      allowOverride: "fullscreen; camera; microphone; display-capture",
    })
    clearLogs()
    confirmDecision = async () => true
    const camResults = [
      await callFrame("plugin-a", "getUserMedia", {
        constraints: { video: true },
        autoStop: true,
      }),
      await callFrame("plugin-a", "getUserMedia", {
        constraints: { audio: true, video: true },
        autoStop: true,
      }),
      await callFrame("plugin-a", "getDisplayMedia"),
      await callFrame("cam-def", "getUserMedia", {
        constraints: { video: true },
        autoStop: true,
      }),
      await callFrame("cam-def", "getUserMedia", {
        constraints: { audio: true, video: true },
        autoStop: true,
      }),
      await callFrame("cam-def", "getDisplayMedia"),
    ]
    record(
      "camera-audioVideo-and-displayCapture-rejected",
      camResults.every((r) => !r.ok) &&
        confirmLogs.length === 0 &&
        requestLogs.every((r) => !r.granted),
      {
        camResults,
        confirmCount: confirmLogs.length,
        requestCount: requestLogs.length,
      }
    )
    await unmountFrame("cam-def")

    // 11. Cross-plugin isolation (opaque B, unauthorized same-origin B2, authorized C, storage, nested iframe)
    const pluginB = registerFrame({
      pluginId: "smoke.unauth-b",
      pluginName: "Unauth B",
      microphoneCsp: false,
      microphoneHeader: false,
      authorized: false,
    })
    const pluginB2 = registerFrame({
      pluginId: "smoke.unauth-b2",
      pluginName: "Unauth B2",
      browser: { microphone: true },
      authorized: false,
    })
    const pluginC = registerFrame({
      pluginId: "smoke.diary-c",
      pluginName: "Diary C",
      browser: { microphone: true },
    })
    const { policy: policyB, mountResult: mountB } = await mountPolicyFrame(
      "plugin-b",
      pluginB.url,
      false
    )
    await mountPolicyFrame("plugin-b2", pluginB2.url, true)
    await mountPolicyFrame("plugin-c", pluginC.url, true)

    await callFrame("plugin-a", "storageWrite", { key: "k", value: "from-A" })
    const readInC = await callFrame("plugin-c", "storageRead", { key: "k" })
    const envC = await callFrame("plugin-c", "env")
    clearLogs()
    confirmDecision = async () => true
    const gumB = await callFrame("plugin-b", "getUserMedia", {
      constraints: { audio: true },
      autoStop: true,
    })
    const gumB2 = await callFrame("plugin-b2", "getUserMedia", {
      constraints: { audio: true },
      autoStop: true,
    })
    const unauthConfirms = confirmLogs.length
    clearLogs()
    const gumC = await callFrame("plugin-c", "getUserMedia", {
      constraints: { audio: true },
      autoStop: true,
    })
    const cConfirms = [...confirmLogs]
    const nestedRes = await callFrame("plugin-a", "nestedIframeTest", {
      url: pluginA.url,
    })
    record(
      "isolation-between-plugin-instances-and-origins",
      policyB.origin === null &&
        policyB.postMessageTargetOrigin === "*" &&
        isAllowedPluginMessageOrigin(policyB, mountB.readyEventOrigin) &&
        envA.origin !== envC.origin &&
        readInC.value === null &&
        !gumB.ok &&
        !gumB2.ok &&
        unauthConfirms === 0 &&
        gumC.ok === true &&
        cConfirms.length === 1 &&
        cConfirms[0].pluginId === pluginC.pluginId &&
        nestedRes.cspViolations.length > 0,
      {
        originA: envA.origin,
        originC: envC.origin,
        readInC,
        gumB,
        gumB2,
        unauthConfirms,
        gumC,
        nestedRes,
      }
    )
    await unmountFrame("plugin-b")
    await unmountFrame("plugin-b2")
    await unmountFrame("plugin-c")

    // 12. Revoke: subsequent request denied + mid-prompt abort denied
    pluginA.authorized = false
    pluginA.abortController.abort()
    clearLogs()
    confirmDecision = async () => true
    const afterRevokeGum = await callFrame("plugin-a", "getUserMedia", {
      constraints: { audio: true },
      autoStop: true,
    })
    const revokeReqs = [...requestLogs]
    const revokeConfirms = confirmLogs.length

    const abortSpec = registerFrame({
      pluginId: "smoke.abort",
      pluginName: "Abort",
      browser: { microphone: true },
    })
    await mountPolicyFrame("abort", abortSpec.url, true)
    clearLogs()
    confirmDecision = async (req) => {
      abortSpec.authorized = false
      abortSpec.abortController.abort()
      return !req.signal.aborted
    }
    const midAbortGum = await callFrame("abort", "getUserMedia", {
      constraints: { audio: true },
      autoStop: true,
    })
    record(
      "revoke-blocks-subsequent-requests-and-aborts-inflight-consent",
      !afterRevokeGum.ok &&
        revokeReqs.length >= 1 &&
        revokeReqs.every((r) => !r.granted) &&
        revokeConfirms === 0 &&
        !midAbortGum.ok &&
        requestLogs.length === 1 &&
        !requestLogs[0].granted,
      { afterRevokeGum, midAbortGum, revokeConfirms }
    )
    await unmountFrame("abort")

    // 13. Track cleanup: explicit track.stop() + revoke-before-unmount + iframe unmount destroys frame
    const cleanupSpec = registerFrame({
      pluginId: "smoke.cleanup",
      pluginName: "Cleanup",
      browser: { microphone: true },
    })
    await mountPolicyFrame("cleanup", cleanupSpec.url, true)
    clearLogs()
    confirmDecision = async () => true
    const live1 = await callFrame("cleanup", "getUserMedia", {
      constraints: { audio: true },
      autoStop: false,
    })
    const stop1 = await callFrame("cleanup", "stopStream", {
      streamIndex: live1.streamIndex,
    })
    const live2 = await callFrame("cleanup", "getUserMedia", {
      constraints: { audio: true },
      autoStop: false,
    })
    cleanupSpec.authorized = false
    cleanupSpec.abortController.abort()
    const statusAfterRevokeBeforeUnmount = await callFrame(
      "cleanup",
      "streamStatus",
      { streamIndex: live2.streamIndex }
    )
    const framesBefore = workbenchWin.webContents.mainFrame.frames.filter(
      (f) => f.url === cleanupSpec.url
    )
    await unmountFrame("cleanup")
    await new Promise((r) => setTimeout(r, 150))
    const framesAfter = workbenchWin.webContents.mainFrame.frames.filter(
      (f) => f.url === cleanupSpec.url
    )
    const oldDetached =
      framesBefore.length === 1 &&
      (framesBefore[0].isDestroyed() || framesBefore[0].detached)
    record(
      "track-cleanup-on-explicit-stop-and-iframe-unmount",
      live1.ok &&
        live1.tracks[0]?.readyState === "live" &&
        stop1.ok &&
        !stop1.active &&
        stop1.states.every((s: string) => s === "ended") &&
        live2.ok &&
        framesBefore.length === 1 &&
        framesAfter.length === 0 &&
        oldDetached,
      {
        stop1,
        statusAfterRevokeBeforeUnmount,
        framesAfterCount: framesAfter.length,
        oldDetached,
      }
    )

    // 14. Remember microphone in this Space: explicit "remember" prompts once,
    //     reuses across same-frame + reopened instances of same Space/plugin/hash,
    //     and still rejects camera/video.
    const remPluginId = "smoke.remember-diary"
    const remHashV1 = "hash-remember-v1"
    const remSpec1 = registerFrame({
      pluginId: remPluginId,
      pluginName: "Remember Diary",
      hash: remHashV1,
      browser: { microphone: true },
    })
    await mountPolicyFrame("rem-1", remSpec1.url, true)
    clearLogs()
    confirmDecision = async () => "remember"
    const remCall1 = await callFrame("rem-1", "getUserMedia", {
      constraints: { audio: true },
      autoStop: true,
    })
    const remCall1Confirms = [...confirmLogs]
    const remCall1Remembers = [...rememberLogs]

    // Second request in same frame: must NOT prompt again
    clearLogs()
    confirmDecision = async () => false
    const remCall2 = await callFrame("rem-1", "getUserMedia", {
      constraints: { audio: true },
      autoStop: true,
    })
    const remCall2Confirms = confirmLogs.length
    const remCall2Remembers = rememberLogs.length
    const remCall2Requests = [...requestLogs]

    // Camera / audio+video must STILL be rejected even while audio is remembered
    clearLogs()
    const remCamVideo = await callFrame("rem-1", "getUserMedia", {
      constraints: { video: true },
      autoStop: true,
    })
    const remCamAudioVideo = await callFrame("rem-1", "getUserMedia", {
      constraints: { audio: true, video: true },
      autoStop: true,
    })
    const remCamConfirms = confirmLogs.length
    await unmountFrame("rem-1")

    // Reopened fresh frame (new UUID) with SAME Space + pluginId + hash: no prompt
    const remReopenSpec = registerFrame({
      pluginId: remPluginId,
      pluginName: "Remember Diary",
      hash: remHashV1,
      browser: { microphone: true },
    })
    await mountPolicyFrame("rem-reopen", remReopenSpec.url, true)
    clearLogs()
    confirmDecision = async () => false
    const remReopenCall = await callFrame("rem-reopen", "getUserMedia", {
      constraints: { audio: true },
      autoStop: true,
    })
    const remReopenConfirms = confirmLogs.length
    record(
      "remember-microphone-prompts-once-for-same-space-plugin-and-hash",
      remCall1.ok === true &&
        remCall1Confirms.length === 1 &&
        remCall1Confirms[0].decision === "remember" &&
        remCall1Remembers.length === 1 &&
        remCall1Remembers[0].hash === remHashV1 &&
        remCall2.ok === true &&
        remCall2Confirms === 0 &&
        remCall2Remembers === 0 &&
        remCall2Requests.some((r) => r.permission === "media" && r.granted) &&
        !remCamVideo.ok &&
        !remCamAudioVideo.ok &&
        remCamConfirms === 0 &&
        remReopenCall.ok === true &&
        remReopenConfirms === 0,
      {
        remCall1,
        remCall1Confirms,
        remCall1Remembers,
        remCall2,
        remCall2Confirms,
        remCamVideo,
        remCamAudioVideo,
        remReopenCall,
        remReopenConfirms,
      }
    )

    // 15. Remember isolation across revision (hash change), other Space, and sibling plugin
    const remSpecV2 = registerFrame({
      pluginId: remPluginId,
      pluginName: "Remember Diary",
      hash: "hash-remember-v2",
      browser: { microphone: true },
    })
    await mountPolicyFrame("rem-v2", remSpecV2.url, true)
    clearLogs()
    confirmDecision = async () => true
    const remV2Call1 = await callFrame("rem-v2", "getUserMedia", {
      constraints: { audio: true },
      autoStop: true,
    })
    const remV2Call1Confirms = confirmLogs.length
    const remV2Call1Remembers = rememberLogs.length
    // Allow-once on v2 must NOT upgrade to remember
    clearLogs()
    confirmDecision = async () => true
    const remV2Call2 = await callFrame("rem-v2", "getUserMedia", {
      constraints: { audio: true },
      autoStop: true,
    })
    const remV2Call2Confirms = confirmLogs.length
    await unmountFrame("rem-v2")

    // Sibling plugin in same Space (even with same hash string) must prompt
    const remSiblingSpec = registerFrame({
      pluginId: "smoke.remember-sibling",
      pluginName: "Remember Sibling",
      hash: remHashV1,
      browser: { microphone: true },
    })
    await mountPolicyFrame("rem-sibling", remSiblingSpec.url, true)
    clearLogs()
    confirmDecision = async () => true
    const remSiblingCall = await callFrame("rem-sibling", "getUserMedia", {
      constraints: { audio: true },
      autoStop: true,
    })
    const remSiblingConfirms = confirmLogs.length
    await unmountFrame("rem-sibling")

    // Different Space with same pluginId + hash v1 must prompt
    const prevSpace = activeSpace
    activeSpace = { id: "space-smoke-2", name: "Second Smoke Space" }
    const remOtherSpaceSpec = registerFrame({
      pluginId: remPluginId,
      pluginName: "Remember Diary",
      hash: remHashV1,
      spaceId: activeSpace.id,
      browser: { microphone: true },
    })
    await mountPolicyFrame("rem-space2", remOtherSpaceSpec.url, true)
    clearLogs()
    confirmDecision = async () => true
    const remSpace2Call = await callFrame("rem-space2", "getUserMedia", {
      constraints: { audio: true },
      autoStop: true,
    })
    const remSpace2Confirms = confirmLogs.length
    await unmountFrame("rem-space2")
    activeSpace = prevSpace

    record(
      "remember-microphone-isolated-across-revisions-spaces-and-plugins",
      remV2Call1.ok === true &&
        remV2Call1Confirms === 1 &&
        remV2Call1Remembers === 0 &&
        remV2Call2.ok === true &&
        remV2Call2Confirms === 1 &&
        remSiblingCall.ok === true &&
        remSiblingConfirms === 1 &&
        remSpace2Call.ok === true &&
        remSpace2Confirms === 1,
      {
        remV2Call1Confirms,
        remV2Call1Remembers,
        remV2Call2Confirms,
        remSiblingConfirms,
        remSpace2Confirms,
      }
    )

    // 16. Revoke clears remembered approval, blocks old frame reuse, and lets reopened frame ask again
    rememberedApprovals.delete(approvalKey(activeSpace.id, remPluginId))
    remReopenSpec.authorized = false
    remReopenSpec.abortController.abort()
    clearLogs()
    confirmDecision = async () => true
    const oldFrameAfterRevoke = await callFrame("rem-reopen", "getUserMedia", {
      constraints: { audio: true },
      autoStop: true,
    })
    const oldFrameConfirms = confirmLogs.length
    await unmountFrame("rem-reopen")

    const remAfterRevokeSpec = registerFrame({
      pluginId: remPluginId,
      pluginName: "Remember Diary",
      hash: remHashV1,
      browser: { microphone: true },
    })
    await mountPolicyFrame("rem-after-revoke", remAfterRevokeSpec.url, true)
    clearLogs()
    confirmDecision = async () => false
    const reopenDeniedAfterRevoke = await callFrame(
      "rem-after-revoke",
      "getUserMedia",
      { constraints: { audio: true }, autoStop: true }
    )
    const reopenDeniedConfirms = confirmLogs.length

    clearLogs()
    confirmDecision = async () => true
    const reopenOnceAfterRevoke = await callFrame(
      "rem-after-revoke",
      "getUserMedia",
      { constraints: { audio: true }, autoStop: true }
    )
    const reopenOnceConfirms = confirmLogs.length
    const reopenOnceRemembers = rememberLogs.length
    await unmountFrame("rem-after-revoke")

    record(
      "revoke-clears-remembered-approval-blocks-old-frame-and-reprompts-on-reopen",
      !oldFrameAfterRevoke.ok &&
        oldFrameConfirms === 0 &&
        !reopenDeniedAfterRevoke.ok &&
        reopenDeniedAfterRevoke.errorName === "NotAllowedError" &&
        reopenDeniedConfirms === 1 &&
        reopenOnceAfterRevoke.ok === true &&
        reopenOnceConfirms === 1 &&
        reopenOnceRemembers === 0 &&
        !rememberedApprovals.has(approvalKey(activeSpace.id, remPluginId)),
      {
        oldFrameAfterRevoke,
        oldFrameConfirms,
        reopenDeniedAfterRevoke,
        reopenDeniedConfirms,
        reopenOnceAfterRevoke,
        reopenOnceConfirms,
        reopenOnceRemembers,
      }
    )

    // 17. Mid-prompt revoke while returning "remember" denies and MUST NOT persist remember
    const remAbortPluginId = "smoke.remember-mid-abort"
    const remAbortSpec = registerFrame({
      pluginId: remAbortPluginId,
      pluginName: "Remember Mid Abort",
      hash: "hash-mid-abort",
      browser: { microphone: true },
    })
    await mountPolicyFrame("rem-mid-abort", remAbortSpec.url, true)
    clearLogs()
    confirmDecision = async () => {
      remAbortSpec.authorized = false
      remAbortSpec.abortController.abort()
      return "remember"
    }
    const remMidAbortGum = await callFrame("rem-mid-abort", "getUserMedia", {
      constraints: { audio: true },
      autoStop: true,
    })
    record(
      "mid-prompt-revoke-during-remember-does-not-persist-approval",
      !remMidAbortGum.ok &&
        requestLogs.length === 1 &&
        !requestLogs[0].granted &&
        rememberLogs.length === 0 &&
        !rememberedApprovals.has(approvalKey(activeSpace.id, remAbortPluginId)),
      {
        remMidAbortGum,
        requestLogs: [...requestLogs],
        rememberLogs: [...rememberLogs],
      }
    )
    await unmountFrame("rem-mid-abort")

    // 18. Dev http://127.0.0.1 workbench host parity (with resolvePluginFramePolicy + microphone 'src')
    await unmountAll()
    if (devServerUrl) {
      uninstallPermissions()
      uninstallPermissions = installPermissions(false)
      await workbenchWin.loadURL(`${devServerUrl}/`)
      const devSpec = registerFrame({
        pluginId: "smoke.dev-http",
        pluginName: "Dev HTTP",
        browser: { microphone: true },
      })
      const { policy: devPolicy, mountResult: devMount } =
        await mountPolicyFrame("dev-http", devSpec.url, true)
      const devEnv = await callFrame("dev-http", "env")
      const devMeta = await getFrameMeta("dev-http")
      clearLogs()
      confirmDecision = async () => true
      const devRec = await callFrame("dev-http", "recordAudio", {
        constraints: { audio: true },
        durationMs: 300,
      })
      record(
        "dev-http-workbench-host-audio-capture",
        devPolicy.allow.includes("microphone 'src'") &&
          isAllowedPluginMessageOrigin(devPolicy, devMount.readyEventOrigin) &&
          isAllowedPluginMessageOrigin(
            devPolicy,
            devMeta.lastReplyEventOrigin
          ) &&
          devEnv.isSecureContext === true &&
          devRec.ok === true &&
          devRec.blobSize > 0 &&
          devRec.playbackOk === true &&
          confirmLogs.length === 1 &&
          requestLogs.some((r) => r.permission === "media" && r.granted),
        { workbenchUrl: workbenchWin.webContents.getURL(), devEnv, devRec }
      )
      await unmountAll()
    }

    const mismatches: Array<{
      id: string
      severity: "bug" | "warning" | "note"
      summary: string
    }> = []
    if (
      !allowSelfGum.ok &&
      (observations.allowMicrophoneSelfOnFile as { confirmCount: number })
        .confirmCount > 0
    ) {
      mismatches.push({
        id: "iframe-allow-microphone-self-fails-after-prompt",
        severity: "warning",
        summary:
          "allow=\"microphone 'self'\" still triggers setPermissionRequestHandler and then rejects getUserMedia with NotAllowedError; use allow=\"microphone 'src'\" via resolvePluginFramePolicy.",
      })
    }
    if (permQueryBefore?.state === "denied") {
      mismatches.push({
        id: "permissions-query-reports-denied-before-prompt",
        severity: "note",
        summary:
          "Subframe permissions.query({ name: 'microphone' }) returns 'denied' before prompt because setPermissionCheckHandler returns false for subframes; plugins must call getUserMedia directly.",
      })
    }
    if (statusAfterRevokeBeforeUnmount?.active === true) {
      mismatches.push({
        id: "revoke-does-not-end-already-live-track-without-unmount",
        severity: "note",
        summary:
          "Revoking authorization blocks subsequent getUserMedia calls, but stopping an already-live track requires track.stop() or unmounting the iframe.",
      })
    }

    const result = {
      status: failures.length === 0 ? "passed" : "failed",
      passedCount: tests.filter((t) => t.passed).length,
      totalCount: tests.length,
      failures,
      mismatches,
      observations,
      tests,
    }
    await fs.writeFile(
      path.join(evidenceDir, "result.json"),
      JSON.stringify(result, null, 2),
      "utf8"
    )
    if (failures.length > 0) process.exitCode = 1
  } finally {
    uninstallPermissions()
    protocol.unhandle("eidos-plugin")
    if (workbenchWin && !workbenchWin.isDestroyed()) workbenchWin.destroy()
    if (devServerUrl) await new Promise<void>((r) => server.close(() => r()))
    app.quit()
  }
}

app.whenReady().then(
  () =>
    run().catch(async (error) => {
      await fs.writeFile(
        path.join(evidenceDir, "result.json"),
        JSON.stringify(
          {
            status: "error",
            error:
              error instanceof Error
                ? (error.stack ?? error.message)
                : String(error),
          },
          null,
          2
        ),
        "utf8"
      )
      process.exitCode = 1
      app.quit()
    }),
  (error) => {
    console.error("app.whenReady failed:", error)
    process.exit(1)
  }
)
