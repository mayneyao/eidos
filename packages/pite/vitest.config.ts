import path from "node:path"
import { fileURLToPath } from "node:url"
import { defineConfig } from "vitest/config"

const pkgRoot = path.dirname(fileURLToPath(import.meta.url))

export default defineConfig({
  resolve: {
    alias: [
      {
        find: "@eidos.space/eidos-file/node-sqlite",
        replacement: path.resolve(pkgRoot, "../eidos-file/src/node-sqlite.ts"),
      },
      {
        find: "@eidos.space/eidos-file",
        replacement: path.resolve(pkgRoot, "../eidos-file/src/index.ts"),
      },
      {
        find: "@eidos.space/plugin-sdk",
        replacement: path.resolve(pkgRoot, "../plugin-sdk/src/index.ts"),
      },
    ],
  },
  test: {
    environment: "node",
    globals: true,
    include: ["src/**/*.test.ts"],
  },
})
