import path from "node:path"
import { fileURLToPath } from "node:url"
import {
  app,
  BrowserWindow,
  dialog,
  type FilesystemPermissionRequest,
  type MediaAccessPermissionRequest,
  type OpenExternalPermissionRequest,
  type PermissionCheckHandlerHandlerDetails,
  type PermissionRequest,
  type Session,
  type WebContents,
  type WebFrameMain,
} from "electron"

import {
  parsePluginInstanceUrl,
  type ParsedPluginInstanceUrl,
} from "../../shared/plugin-frame-policy"

export { parsePluginInstanceUrl, type ParsedPluginInstanceUrl }

const LOOPBACK_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]", "::1"])

const TRUSTED_WORKBENCH_NON_MEDIA_PERMISSIONS = new Set<string>([
  "clipboard-read",
  "clipboard-sanitized-write",
  "fullscreen",
  "notifications",
])

export interface PluginMicrophoneAuthorization {
  ticket: string
  pluginId: string
  pluginName: string
  hash: string
  spaceId: string
  signal: AbortSignal
}

export interface PluginMicrophoneConfirmRequest {
  window: BrowserWindow
  pluginId: string
  pluginName: string
  spaceName: string
  signal: AbortSignal
}

export type PluginMicrophoneConfirmDecision = boolean | "remember"

export interface PluginPermissionSessionController {
  sessionFor(webContents: WebContents):
    | {
        canonical: {
          id: string
          name?: string
        }
      }
    | null
    | undefined
  isWorkbenchWebContents?(webContents: WebContents): boolean
}

export interface InstallPluginSessionPermissionsOptions {
  session: Pick<
    Session,
    "setPermissionCheckHandler" | "setPermissionRequestHandler"
  >
  controller: PluginPermissionSessionController
  authorizeMicrophoneAccess(
    owner: number,
    requestingUrl: string,
    activeSpaceId: string
  ): Promise<PluginMicrophoneAuthorization | null>
  confirmMicrophone?(
    request: PluginMicrophoneConfirmRequest
  ): Promise<PluginMicrophoneConfirmDecision>
  isMicrophoneRemembered?(auth: PluginMicrophoneAuthorization): Promise<boolean>
  rememberMicrophone?(auth: PluginMicrophoneAuthorization): Promise<void>
  devServerUrl?: string
  rendererDistDir?: string
  isPackaged?: boolean
}

export function shouldAllowPluginFrameNavigation(
  mainFrame: WebFrameMain | null | undefined,
  event: {
    isMainFrame: boolean
    url: string
    frame?: WebFrameMain | null
  },
  ownerId: number,
  canLoadPluginFrame?: (ownerId: number, url: string) => boolean
): boolean {
  if (event.isMainFrame) return true
  let initial = false
  let directChild = false
  try {
    const frame = event.frame
    const url = frame?.url
    initial = !url || url === "about:blank"
    directChild = !!frame && !!mainFrame && frame.parent === mainFrame
  } catch {
    return false
  }
  if (!initial || !directChild) return false
  if (!parsePluginInstanceUrl(event.url)) return false
  if (canLoadPluginFrame && !canLoadPluginFrame(ownerId, event.url)) {
    return false
  }
  return true
}

export function isAudioOnlyPermissionCheck(
  details: PermissionCheckHandlerHandlerDetails | undefined
): boolean {
  return details?.mediaType === "audio"
}

export function isAudioOnlyPermissionRequest(
  details:
    | PermissionRequest
    | FilesystemPermissionRequest
    | MediaAccessPermissionRequest
    | OpenExternalPermissionRequest
    | undefined
): boolean {
  if (
    !details ||
    !("mediaTypes" in details) ||
    !Array.isArray(details.mediaTypes)
  ) {
    return false
  }
  return (
    details.mediaTypes.length > 0 &&
    details.mediaTypes.every((type) => type === "audio")
  )
}

function sameDevServerOrigin(candidate: URL, devUrl: URL): boolean {
  if (candidate.protocol !== "http:" && candidate.protocol !== "https:") {
    return false
  }
  if (candidate.origin === devUrl.origin) return true
  return (
    candidate.protocol === devUrl.protocol &&
    candidate.port === devUrl.port &&
    LOOPBACK_HOSTS.has(candidate.hostname.toLowerCase()) &&
    LOOPBACK_HOSTS.has(devUrl.hostname.toLowerCase())
  )
}

export function isTrustedWorkbenchUrl(
  rawUrl: string | undefined | null,
  options: {
    devServerUrl?: string
    rendererDistDir: string
    isPackaged: boolean
  }
): boolean {
  if (typeof rawUrl !== "string" || !rawUrl) return false
  let parsed: URL
  try {
    parsed = new URL(rawUrl)
  } catch {
    return false
  }
  if (parsed.protocol === "eidos-plugin:") return false
  if (!options.isPackaged && options.devServerUrl) {
    try {
      const devUrl = new URL(options.devServerUrl)
      if (sameDevServerOrigin(parsed, devUrl)) return true
    } catch {
      return false
    }
  }
  if (parsed.protocol !== "file:") return false
  try {
    const filePath = path.resolve(fileURLToPath(parsed))
    const distDir = path.resolve(options.rendererDistDir)
    return (
      filePath === path.join(distDir, "index.html") ||
      filePath === path.join(distDir, "file-properties.html")
    )
  } catch {
    return false
  }
}

function isOriginMatchingTrustedWorkbench(
  origin: string,
  trustedUrl: string,
  options: {
    devServerUrl?: string
    rendererDistDir: string
    isPackaged: boolean
  }
): boolean {
  if (!origin) return true
  if (origin.startsWith("eidos-plugin:")) return false
  try {
    const parsedUrl = new URL(trustedUrl)
    if (parsedUrl.protocol === "file:") {
      return origin === "file:///" || origin === "file://" || origin === "null"
    }
    if (!options.isPackaged && options.devServerUrl) {
      const parsedOrigin = new URL(origin)
      const devUrl = new URL(options.devServerUrl)
      return sameDevServerOrigin(parsedOrigin, devUrl)
    }
    return parsedUrl.origin === new URL(origin).origin
  } catch {
    return false
  }
}

function sameWebFrame(a: WebFrameMain, b: WebFrameMain): boolean {
  if (a === b) return true
  if (
    typeof a.frameTreeNodeId === "number" &&
    typeof b.frameTreeNodeId === "number"
  ) {
    return (
      a.frameTreeNodeId === b.frameTreeNodeId &&
      a.processId === b.processId &&
      a.routingId === b.routingId
    )
  }
  return false
}

function isFrameAlive(frame: WebFrameMain | null | undefined): boolean {
  if (!frame) return false
  try {
    if (typeof frame.isDestroyed === "function" && frame.isDestroyed()) {
      return false
    }
    if (frame.detached) return false
    return true
  } catch {
    return false
  }
}

export function findLiveDirectPluginFrame(
  webContents: WebContents,
  exactUrl: string
): WebFrameMain | null {
  const mainFrame = webContents.mainFrame
  if (!isFrameAlive(mainFrame)) return null
  const children = mainFrame.frames
  if (!Array.isArray(children)) return null
  const matches = children.filter((frame) => {
    if (!isFrameAlive(frame)) return false
    try {
      if (frame.parent && frame.parent !== mainFrame) return false
      if (frame.url !== exactUrl) return false
      if (
        typeof frame.visibilityState === "string" &&
        frame.visibilityState !== "visible"
      ) {
        return false
      }
      return true
    } catch {
      return false
    }
  })
  return matches.length === 1 ? matches[0]! : null
}

function isForegroundWindow(
  window: BrowserWindow | null | undefined,
  requireFocused: boolean
): window is BrowserWindow {
  if (!window || window.isDestroyed()) return false
  if (typeof window.isVisible === "function" && !window.isVisible()) {
    return false
  }
  if (typeof window.isMinimized === "function" && window.isMinimized()) {
    return false
  }
  if (
    requireFocused &&
    typeof window.isFocused === "function" &&
    !window.isFocused()
  ) {
    return false
  }
  return true
}

function matchesPluginSecurityOrigin(
  details:
    | PermissionRequest
    | FilesystemPermissionRequest
    | MediaAccessPermissionRequest
    | OpenExternalPermissionRequest,
  expectedOrigin: string
): boolean {
  if (
    !("securityOrigin" in details) ||
    typeof details.securityOrigin !== "string" ||
    details.securityOrigin.length === 0
  ) {
    return true
  }
  const normalized = details.securityOrigin.replace(/\/+$/, "")
  return normalized === expectedOrigin
}

async function defaultConfirmMicrophone(
  request: PluginMicrophoneConfirmRequest
): Promise<PluginMicrophoneConfirmDecision> {
  if (request.window.isDestroyed() || request.signal.aborted) return false
  const result = await dialog.showMessageBox(request.window, {
    signal: request.signal,
    type: "question",
    title: "Allow microphone access",
    message: `Allow ${request.pluginName} to use your microphone?`,
    detail: `Audio only in ${request.spaceName}. Remembering applies to this plugin version until you revoke access or disable the plugin.\n\n${request.pluginId}`,
    buttons: ["Cancel", "Allow once", "Allow and remember in this Space"],
    defaultId: 0,
    cancelId: 0,
    noLink: true,
  })
  if (result.response === 1) return true
  if (result.response === 2) return "remember"
  return false
}

export function installPluginSessionPermissions(
  options: InstallPluginSessionPermissionsOptions
): () => void {
  const { session, controller, authorizeMicrophoneAccess } = options
  const confirmMicrophone =
    options.confirmMicrophone ?? defaultConfirmMicrophone
  const urlPolicy = {
    isPackaged: options.isPackaged ?? app.isPackaged === true,
    devServerUrl:
      options.devServerUrl ??
      (app.isPackaged ? undefined : process.env.VITE_DEV_SERVER_URL),
    rendererDistDir:
      options.rendererDistDir ?? path.join(app.getAppPath(), "dist"),
  }
  const inFlightOwners = new Set<number>()

  const getWorkbenchWindow = (
    webContents: WebContents
  ): BrowserWindow | null => {
    if (webContents.isDestroyed()) return null
    const window = BrowserWindow.fromWebContents(webContents)
    if (!window || window.isDestroyed() || window.webContents !== webContents) {
      return null
    }
    if (controller.isWorkbenchWebContents) {
      if (!controller.isWorkbenchWebContents(webContents)) return null
    } else if (!controller.sessionFor(webContents)) {
      return null
    }
    return window
  }

  const getWebContentsUrl = (webContents: WebContents): string | null => {
    try {
      if (typeof webContents.getURL === "function") {
        const current = webContents.getURL()
        if (current) return current
      }
      if (
        webContents.mainFrame &&
        typeof webContents.mainFrame.url === "string" &&
        webContents.mainFrame.url
      ) {
        return webContents.mainFrame.url
      }
      return null
    } catch {
      return null
    }
  }

  const isTrustedMainWorkbench = (
    webContents: WebContents,
    requestingUrl: string | undefined,
    requestingOrigin?: string,
    securityOrigin?: string
  ): boolean => {
    if (!getWorkbenchWindow(webContents)) return false
    if (
      typeof securityOrigin === "string" &&
      securityOrigin.startsWith("eidos-plugin:")
    ) {
      return false
    }
    if (
      typeof requestingOrigin === "string" &&
      requestingOrigin.startsWith("eidos-plugin:")
    ) {
      return false
    }
    const currentUrl = getWebContentsUrl(webContents)
    if (!isTrustedWorkbenchUrl(currentUrl, urlPolicy)) return false
    if (requestingUrl !== undefined) {
      if (!isTrustedWorkbenchUrl(requestingUrl, urlPolicy)) return false
    }
    if (
      requestingOrigin !== undefined &&
      !isOriginMatchingTrustedWorkbench(
        requestingOrigin,
        requestingUrl ?? currentUrl!,
        urlPolicy
      )
    ) {
      return false
    }
    if (
      securityOrigin !== undefined &&
      securityOrigin.length > 0 &&
      !isOriginMatchingTrustedWorkbench(
        securityOrigin,
        requestingUrl ?? currentUrl!,
        urlPolicy
      )
    ) {
      return false
    }
    if (webContents.mainFrame && !isFrameAlive(webContents.mainFrame)) {
      return false
    }
    return true
  }

  const isAllowedNonMediaPermission = (
    webContents: WebContents,
    permission: string,
    isMainFrame: boolean,
    requestingUrl: string | undefined,
    requestingOrigin?: string,
    securityOrigin?: string
  ): boolean => {
    if (isMainFrame) {
      return (
        TRUSTED_WORKBENCH_NON_MEDIA_PERMISSIONS.has(permission) &&
        isTrustedMainWorkbench(
          webContents,
          requestingUrl,
          requestingOrigin,
          securityOrigin
        )
      )
    }
    if (permission !== "fullscreen") return false
    if (!getWorkbenchWindow(webContents)) return false
    if (!isTrustedWorkbenchUrl(getWebContentsUrl(webContents), urlPolicy)) {
      return false
    }
    const parsed = parsePluginInstanceUrl(requestingUrl)
    if (!parsed) return false
    return !!findLiveDirectPluginFrame(webContents, parsed.url)
  }

  session.setPermissionCheckHandler(
    (webContents, permission, requestingOrigin, details) => {
      if (!webContents || webContents.isDestroyed()) return false
      if (permission !== "media") {
        return isAllowedNonMediaPermission(
          webContents,
          permission,
          details?.isMainFrame === true,
          details?.requestingUrl,
          requestingOrigin,
          details?.securityOrigin
        )
      }
      if (!isAudioOnlyPermissionCheck(details)) return false
      if (!details?.isMainFrame) {
        // Plugin microphone access is always validated asynchronously in
        // setPermissionRequestHandler (explicit consent or Space-remembered
        // hash approval with full frame/window revalidation); never pre-grant
        // synchronous media checks for subframes or expose device labels early.
        return false
      }
      return isTrustedMainWorkbench(
        webContents,
        details.requestingUrl,
        requestingOrigin,
        details.securityOrigin
      )
    }
  )

  session.setPermissionRequestHandler(
    (webContents, permission, callback, details) => {
      let settled = false
      const reply = (granted: boolean) => {
        if (settled) return
        settled = true
        callback(granted)
      }

      if (permission === "display-capture") {
        reply(false)
        return
      }
      if (!webContents || webContents.isDestroyed()) {
        reply(false)
        return
      }
      if (permission !== "media") {
        const securityOrigin =
          "securityOrigin" in details ? details.securityOrigin : undefined
        reply(
          isAllowedNonMediaPermission(
            webContents,
            permission,
            details.isMainFrame,
            details.requestingUrl,
            undefined,
            securityOrigin
          )
        )
        return
      }
      if (!isAudioOnlyPermissionRequest(details)) {
        reply(false)
        return
      }
      if (details.isMainFrame) {
        const securityOrigin =
          "securityOrigin" in details ? details.securityOrigin : undefined
        reply(
          isTrustedMainWorkbench(
            webContents,
            details.requestingUrl,
            undefined,
            securityOrigin
          )
        )
        return
      }

      const parsed = parsePluginInstanceUrl(details.requestingUrl)
      if (!parsed) {
        reply(false)
        return
      }
      if (!matchesPluginSecurityOrigin(details, parsed.origin)) {
        reply(false)
        return
      }

      const window = getWorkbenchWindow(webContents)
      if (!isForegroundWindow(window, true)) {
        reply(false)
        return
      }
      if (!isTrustedWorkbenchUrl(getWebContentsUrl(webContents), urlPolicy)) {
        reply(false)
        return
      }

      const activeSession = controller.sessionFor(webContents)
      if (!activeSession) {
        reply(false)
        return
      }

      const initialFrame = findLiveDirectPluginFrame(webContents, parsed.url)
      if (!initialFrame) {
        reply(false)
        return
      }

      const ownerId = webContents.id
      if (inFlightOwners.has(ownerId)) {
        reply(false)
        return
      }

      inFlightOwners.add(ownerId)
      void (async () => {
        try {
          const auth = await authorizeMicrophoneAccess(
            ownerId,
            parsed.url,
            activeSession.canonical.id
          )
          if (!auth || auth.signal.aborted) {
            reply(false)
            return
          }

          if (
            webContents.isDestroyed() ||
            getWorkbenchWindow(webContents) !== window ||
            !isForegroundWindow(window, true) ||
            controller.sessionFor(webContents)?.canonical.id !== auth.spaceId
          ) {
            reply(false)
            return
          }

          const preDialogFrame = findLiveDirectPluginFrame(
            webContents,
            parsed.url
          )
          if (!preDialogFrame || !sameWebFrame(initialFrame, preDialogFrame)) {
            reply(false)
            return
          }

          const remembered = options.isMicrophoneRemembered
            ? await options.isMicrophoneRemembered(auth)
            : false
          let decision: PluginMicrophoneConfirmDecision = remembered
          if (!remembered) {
            if (
              auth.signal.aborted ||
              webContents.isDestroyed() ||
              getWorkbenchWindow(webContents) !== window ||
              !isForegroundWindow(window, true) ||
              controller.sessionFor(webContents)?.canonical.id !== auth.spaceId
            ) {
              reply(false)
              return
            }
            const beforePromptFrame = findLiveDirectPluginFrame(
              webContents,
              parsed.url
            )
            if (
              !beforePromptFrame ||
              !sameWebFrame(initialFrame, beforePromptFrame)
            ) {
              reply(false)
              return
            }
            decision = await confirmMicrophone({
              window,
              pluginId: auth.pluginId,
              pluginName: auth.pluginName,
              spaceName: activeSession.canonical.name ?? auth.spaceId,
              signal: auth.signal,
            })
            if (decision !== true && decision !== "remember") {
              reply(false)
              return
            }
          }

          const requireFocusedAfter = remembered
          if (
            auth.signal.aborted ||
            webContents.isDestroyed() ||
            getWorkbenchWindow(webContents) !== window ||
            !isForegroundWindow(window, requireFocusedAfter) ||
            controller.sessionFor(webContents)?.canonical.id !== auth.spaceId ||
            !isFrameAlive(initialFrame) ||
            initialFrame.url !== parsed.url
          ) {
            reply(false)
            return
          }

          const postDialogFrame = findLiveDirectPluginFrame(
            webContents,
            parsed.url
          )
          if (
            !postDialogFrame ||
            !sameWebFrame(initialFrame, postDialogFrame)
          ) {
            reply(false)
            return
          }

          const revalidated = await authorizeMicrophoneAccess(
            ownerId,
            parsed.url,
            auth.spaceId
          )
          if (
            !revalidated ||
            revalidated.signal.aborted ||
            revalidated.ticket !== auth.ticket ||
            revalidated.pluginId !== auth.pluginId ||
            revalidated.hash !== auth.hash ||
            revalidated.spaceId !== auth.spaceId
          ) {
            reply(false)
            return
          }

          if (remembered && options.isMicrophoneRemembered) {
            const stillRemembered =
              await options.isMicrophoneRemembered(revalidated)
            if (!stillRemembered || auth.signal.aborted) {
              reply(false)
              return
            }
          }

          if (
            auth.signal.aborted ||
            revalidated.signal.aborted ||
            webContents.isDestroyed() ||
            getWorkbenchWindow(webContents) !== window ||
            !isForegroundWindow(window, requireFocusedAfter) ||
            controller.sessionFor(webContents)?.canonical.id !== auth.spaceId
          ) {
            reply(false)
            return
          }

          const finalFrame = findLiveDirectPluginFrame(webContents, parsed.url)
          if (!finalFrame || !sameWebFrame(initialFrame, finalFrame)) {
            reply(false)
            return
          }

          if (decision === "remember" && options.rememberMicrophone) {
            await options.rememberMicrophone(revalidated)
            if (
              auth.signal.aborted ||
              revalidated.signal.aborted ||
              webContents.isDestroyed() ||
              getWorkbenchWindow(webContents) !== window ||
              !isForegroundWindow(window, false) ||
              controller.sessionFor(webContents)?.canonical.id !== auth.spaceId
            ) {
              reply(false)
              return
            }
            const afterRememberFrame = findLiveDirectPluginFrame(
              webContents,
              parsed.url
            )
            if (
              !afterRememberFrame ||
              !sameWebFrame(initialFrame, afterRememberFrame)
            ) {
              reply(false)
              return
            }
            if (options.isMicrophoneRemembered) {
              const confirmedRemembered =
                await options.isMicrophoneRemembered(revalidated)
              if (!confirmedRemembered || auth.signal.aborted) {
                reply(false)
                return
              }
            }
          }

          reply(true)
        } catch {
          reply(false)
        } finally {
          inFlightOwners.delete(ownerId)
        }
      })()
    }
  )

  return () => {
    inFlightOwners.clear()
    session.setPermissionCheckHandler(null)
    session.setPermissionRequestHandler(null)
  }
}
