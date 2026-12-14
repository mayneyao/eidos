import fs from "node:fs/promises"
import path from "node:path"
import os from "node:os"
import {
  draftManifest,
  isPluginDraft,
} from "../../../shared/agent/agent-plugin"

export async function compileDraft(draft: unknown) {
  if (!isPluginDraft(draft)) throw Error("Invalid plugin draft")
  const { compilePlugin } = await import("@eidos.space/plugin-runtime/compiler")
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "lite-plugin-"))
  try {
    await fs.writeFile(
      path.join(dir, "plugin.json"),
      JSON.stringify(draftManifest(draft))
    )
    await fs.writeFile(
      path.join(dir, draft.kind === "theme" ? "theme.css" : "main.ts"),
      draft.source
    )
    return (await compilePlugin(dir)).bytes
  } finally {
    await fs.rm(dir, { recursive: true, force: true })
  }
}
