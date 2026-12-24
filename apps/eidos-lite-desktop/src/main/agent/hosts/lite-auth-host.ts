import path from "node:path"
import type {
  AuthDirectories,
  AuthHost,
  DevicePrompt,
} from "@eidos.space/pite/client"
import { app, shell } from "electron"
import { agentPaths, type EidosHome } from "../../eidos-home"
import { loginUrl } from "../provider-login"
import { modelDirectories } from "../worker-manager"

export interface LiteAuthHostDeps {
  home: EidosHome
  onOpenBrowser?: (url: string) => Promise<void> | void
  onDevicePrompt?: (prompt: DevicePrompt) => Promise<void> | void
  onProvidersChanged?: () => void
}

/**
 * Electron Main AuthHost adapter providing Eidos Lite's credential directories,
 * HTTPS-allowlisted OAuth browser launches, and device prompt forwarding.
 */
export function createLiteAuthHost(deps: LiteAuthHostDeps): AuthHost {
  const paths = agentPaths(deps.home.home)
  return {
    async getDirectories(): Promise<AuthDirectories> {
      return {
        agentDir: paths.agent,
        providerDirs: modelDirectories(deps.home),
        sharedSkillsDir:
          deps.home.source === "default"
            ? path.join(app.getPath("home"), ".agents", "skills")
            : undefined,
      }
    },

    async openExternalUrl(url: string): Promise<void> {
      const parsed = new URL(url)
      if (parsed.protocol !== "https:") {
        throw new Error("Blocked non-HTTPS auth URL")
      }
      if (deps.onOpenBrowser) {
        await deps.onOpenBrowser(parsed.href)
        return
      }
      await shell.openExternal(parsed.href)
    },

    async presentDevicePrompt(prompt: DevicePrompt): Promise<void> {
      const validated = loginUrl(
        prompt.provider,
        prompt.verificationUri,
        "device"
      )
      if (
        !validated ||
        typeof prompt.code !== "string" ||
        !prompt.code.trim() ||
        prompt.code.length > 128
      ) {
        throw new Error("Invalid device login prompt")
      }
      await deps.onDevicePrompt?.({
        ...prompt,
        host: validated.host,
        verificationUri: validated.href,
      })
    },

    notifyProvidersChanged(): void {
      deps.onProvidersChanged?.()
    },
  }
}
