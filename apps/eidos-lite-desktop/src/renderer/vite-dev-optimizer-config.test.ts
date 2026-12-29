import { existsSync } from "node:fs"
import path from "node:path"
import { fileURLToPath } from "node:url"

import { describe, expect, it } from "vitest"

import viteConfig from "../../vite.config.ts"

const appRoot = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../.."
)

describe("Eidos Lite dev dep optimizer", () => {
  it("warms the lazy roots so their deps are found on the first pass", async () => {
    const resolveConfig =
      typeof viteConfig === "function" ? viteConfig : async () => viteConfig
    const config = (await resolveConfig({
      command: "serve",
      mode: "development",
    })) as {
      optimizeDeps?: {
        entries?: string[]
        include?: string[]
        exclude?: string[]
        disabled?: unknown
        noDiscovery?: unknown
        ignoreOutdatedRequests?: unknown
      }
    }
    const { optimizeDeps } = config
    expect(optimizeDeps).toBeDefined()
    for (const covered of [
      "src/renderer/agent/agent-panel.tsx",
      "src/renderer/space-file-tree.tsx",
      "src/renderer/version-text-diff-worker.ts",
      "src/renderer/eidos-file-workbench.tsx",
      "../../packages/eidos-file-ui/src/index.ts",
    ]) {
      expect(optimizeDeps?.entries, covered).toContain(covered)
    }
    for (const entry of optimizeDeps?.entries ?? []) {
      expect(existsSync(path.resolve(appRoot, entry)), entry).toBe(true)
    }
    expect(optimizeDeps?.include).toContain("@pierre/trees")
    expect(optimizeDeps?.exclude).toContain("electron")
    expect(optimizeDeps?.disabled).toBeUndefined()
    expect(optimizeDeps?.noDiscovery).toBeUndefined()
    expect(optimizeDeps?.ignoreOutdatedRequests).toBeUndefined()
  })
})
