import type { MediaRef, PluginDraft } from "../protocol/schema"

export interface PluginBuildHost {
  isPluginAuthoringEnabled(threadId: string): Promise<boolean>
  compileDraft(
    draft: PluginDraft
  ): Promise<
    | { ok: true; hash: string; packageBlob?: MediaRef }
    | { ok: false; diagnostic: string }
  >
  isInstalled?(pluginId: string, hash: string): Promise<boolean>
  installDraft?(spaceId: string, draft: PluginDraft): Promise<boolean>
}
