import { readFileSync } from "node:fs"

export function mobileMarketIndex() {
  return {
    name: "mobile-plugin-market-index",
    generateBundle() {
      // A local preview can exercise an unpublished registry change on a simulator.
      const preview = process.env.EIDOS_MOBILE_REGISTRY_PREVIEW
      if (!preview) return
      const fileName = "plugins.mobile-v1.registry.json"
      this.emitFile({
        type: "asset",
        fileName,
        source: readFileSync(preview),
      })
    },
  }
}
