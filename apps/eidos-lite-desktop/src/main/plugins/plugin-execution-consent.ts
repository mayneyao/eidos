import { createHash } from "node:crypto"
import { createReadStream } from "node:fs"
import fs from "node:fs/promises"
import path from "node:path"
import type { PluginManifest } from "@eidos.space/plugin-sdk"
import { PluginError } from "@eidos.space/plugin-runtime/rpc"
import { findSidecarCommand, type SidecarBinding } from "./plugin-sidecar"
import type { BackgroundBinding } from "./plugin-background"
import type { PluginStore } from "./plugin-store"

export interface ExecutionReview {
  background: boolean
  native?: { executable: string; identity: string }
  detail: string
}

export function declaresBrowserMicrophone(
  manifest: Pick<PluginManifest, "browser">
): boolean {
  return manifest.browser?.microphone === true
}

/** Consent binds the reviewed package, actual program bytes, argv and Space root. */
export async function nativeExecutionIdentity(
  hash: string,
  manifest: PluginManifest,
  cwd: string,
  executable: string,
  signal?: AbortSignal
) {
  signal?.throwIfAborted()
  const realExecutable = await fs.realpath(executable),
    root = await fs.realpath(cwd)
  const relative = path.relative(root, realExecutable)
  if (
    !relative ||
    (!path.isAbsolute(relative) &&
      relative !== ".." &&
      !relative.startsWith(`..${path.sep}`))
  )
    throw new PluginError(
      "PERMISSION_DENIED",
      "Native executable cannot be inside the Space"
    )
  const stat = await fs.stat(realExecutable)
  if (!stat.isFile())
    throw new PluginError("INVALID_REQUEST", "Native executable must be a file")
  const content = createHash("sha256")
  for await (const chunk of createReadStream(realExecutable, { signal }))
    content.update(chunk)
  signal?.throwIfAborted()
  return createHash("sha256")
    .update(
      JSON.stringify([
        hash,
        manifest.id,
        manifest.sidecar,
        executable,
        realExecutable,
        root,
        content.digest("hex"),
        stat.mode,
        stat.uid,
        stat.gid,
      ])
    )
    .digest("hex")
}

export async function executionReview(
  manifest: PluginManifest,
  hash: string,
  cwd?: string
): Promise<ExecutionReview> {
  const details: string[] = []
  if (manifest.eidosFiles) {
    const files = manifest.eidosFiles
    details.push(
      "Can " +
        [
          files.read ? "read tables, fields, and rows in .eidos files" : "",
          files.write
            ? "create or modify tables, fields, and rows in .eidos files"
            : "",
          files.attachments
            ? files.write
              ? "read linked attachments and store new attachments in File fields"
              : "read linked attachment content and thumbnails"
            : "",
        ]
          .filter(Boolean)
          .join(", ") +
        " in this Space while this approved plugin version is enabled. This permission does not grant arbitrary non-Eidos Space files."
    )
  }
  if (manifest.ai) {
    const remoteAi = manifest.ai.filter(
      (op) => op !== "transcribe" && op !== "translate"
    )
    if (remoteAi.length) {
      details.push(
        "Model access: " +
          remoteAi.join(", ") +
          ". This plugin can send data to your selected default model providers and incur charges, including after you change defaults."
      )
    }
    if (manifest.ai.includes("transcribe")) {
      details.push(
        "Local audio transcription: transcribe. This plugin can transcribe audio files locally on this device using your configured speech model."
      )
    }
    if (manifest.ai.includes("translate")) {
      details.push(
        "Local translation: translate. This plugin can translate text locally on this device using cached language models. Translation does not download models or send text to external providers."
      )
    }
  }
  if (declaresBrowserMicrophone(manifest)) {
    details.push(
      "Microphone access: Standalone pages in this plugin can request audio-only microphone access in this Space. Installing or enabling does not pre-approve microphone capture; you can approve each request once or choose to remember it for this Space and plugin revision, and revoke it at any time. Camera and screen capture are never allowed."
    )
  }
  if (manifest.agent) {
    if (manifest.agent.database)
      details.push(
        "Can request a separate Space database grant. Context sharing and completed-turn access are optional and off until approved."
      )
    if (manifest.agent.observe)
      details.push(
        "Observe recent and live agent activity in this window and Space (session IDs, tool categories and status, without messages or arguments)."
      )
    if (manifest.agent.metrics)
      details.push(
        "Include tool names, model ID, activity times, token totals and context usage."
      )
    if (manifest.agent.sessionTitles)
      details.push(
        "Read session titles, which can contain text from your first message."
      )
    for (const tool of manifest.agent.tools ?? [])
      details.push(
        `Pite tool: ${tool.id} (sandboxed)${tool.ui?.draft ? " · can suggest chat drafts for review" : ""}${tool.extensions ? " · reads the selected file header for " + tool.extensions.join(", ") : ""}`
      )
    for (const skill of manifest.agent.skills ?? [])
      details.push(
        `Pite skill: /plugin:${manifest.id}:${skill.id} · adds instructions when invoked`
      )
  }
  if (manifest.background) {
    details.push(
      `Background: may run after its View closes${manifest.background.autoStart ? " and automatically when this Space opens" : " when a View requests it"}.`
    )
    if (manifest.background.fileHistory)
      details.push(
        "Background can observe opened file paths and times in this Space."
      )
    if (manifest.storage)
      details.push(
        "Background can read and write this plugin's device-local private storage."
      )
    details.push(
      `Background network origins: ${manifest.background.networkOrigins?.join(", ") || (manifest.background.network && manifest.background.networkOrigins === undefined ? "All public HTTPS/WSS services" : "None")}. Bluetooth devices require separate selection.`
    )
  }
  let native: ExecutionReview["native"]
  if (manifest.sidecar) {
    if (manifest.sidecar.configurable)
      details.push(
        "This plugin can configure the native executable and arguments. Each changed launch is reviewed separately before execution."
      )
    const executable = cwd
      ? await findSidecarCommand(manifest.sidecar.command, process.env, cwd)
      : null
    if (executable && cwd)
      native = {
        executable,
        identity: await nativeExecutionIdentity(
          hash,
          manifest,
          cwd,
          executable
        ),
      }
    details.push(
      `Native program: ${manifest.sidecar.command}. It runs with your operating system permissions, outside the plugin JavaScript sandbox and its file/network restrictions.`
    )
    details.push(
      native
        ? `Executable: ${native.executable}\nArguments: ${JSON.stringify(manifest.sidecar.args ?? [])}\nWorking folder: ${cwd}`
        : "The installed program and working folder will be reviewed on first use in a Space."
    )
  }
  if (details.length)
    details.push(
      "Approval is remembered for this Space and plugin revision. Disabling or uninstalling revokes it. A changed native program requires renewed approval. Installation does not start a native program."
    )
  return {
    background: !!manifest.background,
    ...(native ? { native } : {}),
    detail: details.join("\n\n"),
  }
}

/** Called only after the user accepted the installation/enablement review. */
export async function grantReviewedExecution(
  store: PluginStore,
  manifest: PluginManifest,
  hash: string,
  space: string,
  review: ExecutionReview,
  cwd?: string
) {
  const scope = (await store.config()).spaces[space]?.plugins[manifest.id]
  if (!scope?.enabled) return
  if (
    manifest.agent ||
    manifest.ai ||
    manifest.eidosFiles ||
    declaresBrowserMicrophone(manifest)
  )
    await store.approveExecution(manifest.id, space, hash, "agentApproval")
  if (review.background) await store.approveBackground(manifest.id, space, hash)
  if (
    review.native &&
    cwd &&
    (await nativeExecutionIdentity(
      hash,
      manifest,
      cwd,
      review.native.executable
    )) === review.native.identity
  )
    await store.approveSidecar(manifest.id, space, hash, review.native.identity)
}

export async function approveBackgroundExecution(
  store: PluginStore,
  binding: BackgroundBinding,
  signal: AbortSignal,
  confirm: () => Promise<boolean>
) {
  signal.throwIfAborted()
  const approved = await store.backgroundApproved(
    binding.manifest.id,
    binding.space,
    binding.hash
  )
  if (!approved && !(await confirm())) return false
  await binding.authorize()
  signal.throwIfAborted()
  if (!approved)
    await store.approveBackground(
      binding.manifest.id,
      binding.space,
      binding.hash
    )
  return true
}

export async function approveNativeExecution(
  store: PluginStore,
  binding: SidecarBinding,
  executable: string,
  signal: AbortSignal,
  confirm: () => Promise<boolean>
) {
  const identity = await nativeExecutionIdentity(
    binding.hash,
    binding.manifest,
    binding.cwd,
    executable,
    signal
  )
  const approved = await store.sidecarApproved(
    binding.manifest.id,
    binding.space,
    binding.hash,
    identity
  )
  if (!approved && !(await confirm())) return false
  await binding.authorize()
  signal.throwIfAborted()
  if (
    (await nativeExecutionIdentity(
      binding.hash,
      binding.manifest,
      binding.cwd,
      executable,
      signal
    )) !== identity
  )
    throw new PluginError(
      "STALE_REVISION",
      "Native program changed during approval; try again"
    )
  if (!approved)
    await store.approveSidecar(
      binding.manifest.id,
      binding.space,
      binding.hash,
      identity
    )
  return true
}
