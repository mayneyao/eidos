import { createHash } from "node:crypto"
import type { PluginBuildHost, PluginDraft } from "@eidos.space/pite/client"
import { app } from "electron"
import { compileDraft } from "../plugins/agent-plugin"

export interface LitePluginBuildHostDeps {
  isEnabled: (threadId: string) => Promise<boolean> | boolean
}

/**
 * Electron Main PluginBuildHost adapter wrapping Eidos Lite's esbuild-based
 * `compileDraft` compiler with temp/app path sanitization.
 */
export function createLitePluginBuildHost(
  deps: LitePluginBuildHostDeps
): PluginBuildHost {
  return {
    async isPluginAuthoringEnabled(threadId: string): Promise<boolean> {
      return Boolean(await deps.isEnabled(threadId))
    },

    async compileDraft(draft: PluginDraft) {
      try {
        await compileDraft(draft as never)
        const hash = createHash("sha256")
          .update(JSON.stringify(draft))
          .digest("hex")
        return { ok: true as const, hash }
      } catch (error) {
        const diagnostic = String(error)
          .replaceAll(app.getPath("temp"), "")
          .replaceAll(app.getAppPath(), "")
          .slice(0, 1500)
        return { ok: false as const, diagnostic }
      }
    },
  }
}
