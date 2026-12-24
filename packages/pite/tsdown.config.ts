import { defineConfig } from "tsdown"

export default defineConfig([
  {
    entry: {
      index: "src/index.ts",
      client: "src/client.ts",
      "protocol/index": "src/protocol/index.ts",
      "hosts/index": "src/hosts/index.ts",
    },
    format: "esm",
    dts: true,
    sourcemap: true,
    clean: true,
    deps: {
      neverBundle: [
        "@earendil-works/pi-ai",
        "@earendil-works/pi-ai/lazy-oauth",
        "@earendil-works/pi-ai/providers/google",
        "@earendil-works/pi-coding-agent",
        "@eidos.space/eidos-file",
        "@eidos.space/eidos-file/node-sqlite",
        "@eidos.space/plugin-sdk",
        "chokidar",
        "ignore",
        "node:sqlite",
        "typebox",
        "yaml",
      ],
    },
  },
  {
    entry: {
      cli: "src/cli/main.ts",
    },
    format: "esm",
    dts: true,
    sourcemap: true,
    clean: false,
    banner: {
      js: "#!/usr/bin/env node",
    },
    deps: {
      neverBundle: [
        "@earendil-works/pi-ai",
        "@earendil-works/pi-ai/lazy-oauth",
        "@earendil-works/pi-ai/providers/google",
        "@earendil-works/pi-coding-agent",
        "@eidos.space/eidos-file",
        "@eidos.space/eidos-file/node-sqlite",
        "@eidos.space/plugin-sdk",
        "chokidar",
        "ignore",
        "node:sqlite",
        "typebox",
        "yaml",
      ],
    },
  },
])
