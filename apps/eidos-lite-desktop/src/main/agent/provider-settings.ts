import { loginUrl } from "./provider-login"
import { BrowserWindow, ipcMain, shell } from "electron"
import { IPC_CHANNELS } from "../../shared/contracts"
import type {
  ProviderAction,
  ProviderResult,
  ProviderRequest,
} from "../../shared/agent/providers"
import { agentPaths, type EidosHome } from "../eidos-home"
import type { WindowController } from "../window-controller"
import { forkProviderWorker, modelDirectories } from "./worker-manager"

// Only the trusted settings window can mutate credentials. Never load extensions
// or open a Space in the short-lived settings process.
export function registerProviderSettings(
  controller: WindowController,
  home: EidosHome
) {
  let deviceUrl: string | undefined
  let cancel: (() => void) | undefined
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
      const worker = forkProviderWorker(home)
      return new Promise((resolve) => {
        const stop = () => finish({ providers: [], error: "cancelled" })
        const fail = () => finish({ providers: [], error: "storage" })
        const loginFailed = () => finish({ providers: [], error: "login" })
        const timer =
          action.type === "login"
            ? setTimeout(loginFailed, 610000)
            : setTimeout(fail, 190000)
        function finish(result: ProviderResult) {
          if (cancel !== stop) return
          cancel = undefined
          deviceUrl = undefined
          clearTimeout(timer)
          sender.off("destroyed", stop)
          sender.off("render-process-gone", stop)
          worker.kill()
          resolve(result)
          if (
            !result.error &&
            action.type !== "test" &&
            action.type !== "verify" &&
            action.type !== "list"
          ) {
            for (const win of BrowserWindow.getAllWindows())
              if (!win.isDestroyed() && controller.sessionFor(win.webContents))
                win.webContents.send(IPC_CHANNELS.piProvidersChanged)
          }
        }
        cancel = stop
        sender.once("destroyed", stop)
        sender.once("render-process-gone", stop)
        worker.once("exit", fail)
        worker.on(
          "message",
          (data: {
            authorize?: string
            device?: { url: string; code: string }
            result?: ProviderResult
          }) => {
            if (cancel !== stop) return
            if (data.authorize && action.type === "login") {
              const url = loginUrl(action.provider, data.authorize, "browser")
              if (!url) return loginFailed()
              void shell.openExternal(url.href).catch(loginFailed)
            } else if (data.device && action.type === "login") {
              const url = loginUrl(action.provider, data.device.url, "device")
              const code = data.device.code
              if (
                !url ||
                typeof code !== "string" ||
                !code.trim() ||
                code.length > 128
              )
                return loginFailed()
              deviceUrl = url.href
              sender.send(IPC_CHANNELS.piDevicePrompt, { host: url.host, code })
            } else if (data.result) finish(data.result)
          }
        )
        worker.postMessage({
          type: "provider-settings",
          action,
          agentDir: agentPaths(home.home).agent,
          providerDirs: modelDirectories(home),
        } satisfies ProviderRequest)
      })
    }
  )
  return () => cancel?.()
}
