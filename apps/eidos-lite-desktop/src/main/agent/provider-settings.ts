import type { DevicePrompt } from "@eidos.space/pite/client"
import { BrowserWindow, ipcMain, shell } from "electron"
import type {
  ProviderAction,
  ProviderResult,
} from "../../shared/agent/providers"
import { IPC_CHANNELS } from "../../shared/contracts"
import type { EidosHome } from "../eidos-home"
import type { WindowController } from "../window-controller"
import { createLiteAuthHost } from "./hosts/lite-auth-host"
import { getSharedPiteDaemon, type PiteDaemon } from "./pite-daemon"
import { loginUrl } from "./provider-login"

// Only the trusted settings window can mutate credentials. Routes all provider
// operations through the shared multiplexed PiteDaemon (zero per-request forks).
export function registerProviderSettings(
  controller: WindowController,
  home: EidosHome,
  daemonOverride?: PiteDaemon
) {
  const daemon = daemonOverride ?? getSharedPiteDaemon(home)
  let deviceUrl: string | undefined
  let activeAbort: AbortController | undefined
  let activeSender: Electron.WebContents | undefined
  let cancel: (() => void) | undefined

  const broadcastProvidersChanged = () => {
    for (const win of BrowserWindow.getAllWindows()) {
      if (!win.isDestroyed() && controller.sessionFor(win.webContents)) {
        win.webContents.send(IPC_CHANNELS.piProvidersChanged)
      }
    }
  }

  daemon.attachHosts({
    auth: createLiteAuthHost({
      home,
      onOpenBrowser: async (url) => {
        await shell.openExternal(url)
      },
      onDevicePrompt: (prompt: DevicePrompt) => {
        const validated = loginUrl(
          prompt.provider,
          prompt.verificationUri,
          "device"
        )
        if (!validated) return
        deviceUrl = validated.href
        if (activeSender && !activeSender.isDestroyed()) {
          activeSender.send(IPC_CHANNELS.piDevicePrompt, {
            host: validated.host,
            code: prompt.code,
          })
        }
      },
      onProvidersChanged: broadcastProvidersChanged,
    }),
  })

  ipcMain.handle(
    IPC_CHANNELS.piProviders,
    async (
      { sender, senderFrame },
      action: ProviderAction
    ): Promise<ProviderResult> => {
      if (
        !controller.isSettingsSender(sender) ||
        senderFrame !== sender.mainFrame ||
        !action ||
        !(await controller.getPreferences()).builtInPlugins.agent ||
        sender.isDestroyed()
      )
        return { providers: [], error: "invalid" }
      if (action.type === "cancel") {
        cancel?.()
        return { providers: [], error: "cancelled" }
      }
      if (action.type === "open-device") {
        if (!deviceUrl) return { providers: [], error: "invalid" }
        try {
          await shell.openExternal(deviceUrl)
          return { providers: [] }
        } catch {
          return { providers: [], error: "login" }
        }
      }
      if (cancel) return { providers: [], error: "busy" }

      const abortController = new AbortController()
      activeAbort = abortController
      activeSender = sender
      const timeoutMs = action.type === "login" ? 610_000 : 190_000

      const stop = () => {
        if (activeAbort !== abortController) return
        abortController.abort()
      }
      cancel = stop
      sender.once("destroyed", stop)
      sender.once("render-process-gone", stop)

      try {
        const result = await daemon.request<ProviderResult>(
          "auth/action",
          { action },
          { timeoutMs, signal: abortController.signal }
        )
        if (
          !result.error &&
          action.type !== "test" &&
          action.type !== "verify" &&
          action.type !== "list"
        ) {
          broadcastProvidersChanged()
        }
        return result
      } catch {
        if (abortController.signal.aborted) {
          return { providers: [], error: "cancelled" }
        }
        return {
          providers: [],
          error: action.type === "login" ? "login" : "storage",
        }
      } finally {
        if (cancel === stop) cancel = undefined
        if (activeAbort === abortController) activeAbort = undefined
        if (activeSender === sender) activeSender = undefined
        deviceUrl = undefined
        sender.off("destroyed", stop)
        sender.off("render-process-gone", stop)
      }
    }
  )

  return () => cancel?.()
}
