import { bundlePiWorker } from "./scripts/bundle-pi-worker"
import path from "node:path"
import { readFileSync } from "node:fs"
import { fileURLToPath } from "node:url"
import tailwindcss from "@tailwindcss/vite"
import react from "@vitejs/plugin-react"
import { defineConfig, loadEnv, type Plugin } from "vite"
import electron from "vite-plugin-electron/simple"

import { eidosFileUiSourceAliases } from "../../packages/eidos-file-ui/vite-source-aliases"
import { markdownEditorSourceAliases } from "../../packages/markdown/vite-source-aliases"

import {
  EIDOS_LITE_SERVICE_ENVIRONMENTS,
  type EidosLiteEnvironmentName,
} from "./src/shared/service-environment"
import { cleanElectronOutput } from "./src/main/electron-output-cleaner"
import {
  configureDevelopmentGraftSdk,
  readGraftSourceSnapshotPolicy,
} from "./scripts/graft-snapshot-policy.mjs"
import { resolveSparkPublicKey } from "./scripts/spark-key-policy.mjs"

import { withStartupShell } from "./src/main/startup-document"
import { builtinSkillFiles, builtins } from "./src/shared/agent/agent-skills"

const appRoot = path.dirname(fileURLToPath(import.meta.url))
const piteRoot = path.resolve(appRoot, "../../packages/pite")
const piteBuiltinSkillFiles = JSON.parse(
  readFileSync(
    path.join(piteRoot, "src/skills/builtin-skill-files.json"),
    "utf8"
  )
) as Record<string, string[]>

// hexis is canonical in packages/pite/skills/hexis. The legacy Pi worker
// reads its bundled copy from skills/<name>, so emit that asset from the
// shared Pite source instead of a Lite-local duplicate.
// Pi's provider modules include CommonJS and dynamic imports. Emit a self-contained
// worker so the desktop package doesn't need a second production node_modules tree.
function piWorker(): Plugin {
  return {
    name: "lite-pi-worker",
    async generateBundle() {
      for (const name of builtins) {
        for (const file of ["SKILL.md", ...builtinSkillFiles[name]]) {
          const skill =
            name === "hexis"
              ? path.join(piteRoot, "skills", name, file)
              : path.join(appRoot, "src/runtime/agent/skills", name, file)
          this.addWatchFile(skill)
          this.emitFile({
            type: "asset",
            fileName: path.posix.join("skills", name, file),
            source: readFileSync(skill),
          })
        }
      }
      for (const [name, references] of Object.entries(piteBuiltinSkillFiles)) {
        for (const file of ["SKILL.md", ...references]) {
          const skill = path.join(piteRoot, "skills", name, file)
          this.addWatchFile(skill)
          this.emitFile({
            type: "asset",
            fileName: path.posix.join("pite-skills", name, file),
            source: readFileSync(skill),
          })
        }
      }
      // Single shared worker hosting the multiplexed Pite daemon and the
      // legacy PiAgent chat channels; no per-tab worker bundle.
      const entry = path.join(appRoot, "src/runtime/agent/pite-worker.ts")
      this.addWatchFile(entry)
      const result = await bundlePiWorker(entry)
      for (const input of Object.keys(result.metafile.inputs))
        if (!input.includes("node_modules/"))
          this.addWatchFile(path.resolve(input))
      this.emitFile({
        type: "asset",
        fileName: "pite-worker.js",
        source: result.outputFiles[0].contents,
      })
    },
  }
}

// Lite production runs Eidos Files only through the Rust runtime. The
// package barrel/node-sqlite aliases below resolve to Lite-private pure
// entries, so the JS `EidosFileRuntime` core, the `Runtime.create`/`open`
// service, and the node-sqlite wrappers are unreachable from production
// imports. This plugin is the bundle-level backstop: these literals are
// unique to those JS runtime modules (keep in sync with
// scripts/verify-electron-output.mjs) and survive minification, so a chunk
// containing one cannot be tree-shaken output of a pure helper.
const JS_RUNTIME_SIGNATURES = [
  "Runtime.create requires an empty database",
  "Eidos Runtime 1.0 is required",
  "Eidos File already exists:",
  "Eidos File not found:",
  "Cursor sort value is invalid",
  "Sort boundary is invalid",
]

function assertNoJsEidosRuntime(): Plugin {
  return {
    name: "lite-assert-no-js-eidos-runtime",
    generateBundle(_options, bundle) {
      for (const [fileName, item] of Object.entries(bundle)) {
        if (item.type !== "chunk") continue
        for (const signature of JS_RUNTIME_SIGNATURES) {
          if (item.code.includes(signature)) {
            this.error(
              `JS Eidos File Runtime signature "${signature}" in ${fileName}; ` +
                `Lite production must use the Rust runtime via the pure eidos-file entry`
            )
          }
        }
      }
    },
  }
}

function buildEnvironmentManifest(
  environment: EidosLiteEnvironmentName,
  graftSourceSnapshot: boolean,
  sparkKey: ReturnType<typeof resolveSparkPublicKey>
): Plugin {
  return {
    name: "eidos-lite-build-environment-manifest",
    generateBundle() {
      const sitePreload = path.join(
        appRoot,
        "src/preload/site-link-preload.cjs"
      )
      this.addWatchFile(sitePreload)
      this.emitFile({
        type: "asset",
        fileName: "site-link-preload.cjs",
        source: readFileSync(sitePreload),
      })
      this.emitFile({
        type: "asset",
        fileName: "spark-key-build-policy.json",
        source: `${JSON.stringify(sparkKey)}\n`,
      })
      this.emitFile({
        type: "asset",
        fileName: "graft-sdk-build-policy.json",
        source: `${JSON.stringify({ sourceSnapshot: graftSourceSnapshot })}\n`,
      })
      this.emitFile({
        type: "asset",
        fileName: "contracts.ts",
        source: readFileSync(
          path.resolve(appRoot, "../../packages/plugin-sdk/src/index.ts"),
          "utf8"
        ),
      })
      this.emitFile({
        type: "asset",
        fileName: "eidos-lite-build-environment.json",
        source: `${JSON.stringify(
          EIDOS_LITE_SERVICE_ENVIRONMENTS[environment],
          null,
          2
        )}\n`,
      })
    },
  }
}

const aliases = [
  {
    find: /^@eidos\.space\/plugin-runtime\/(.+)$/,
    replacement: path.resolve(
      appRoot,
      "../../packages/plugin-runtime/src/$1.ts"
    ),
  },
  ...eidosFileUiSourceAliases(),
  ...markdownEditorSourceAliases(),
  {
    find: "@eidos.space/pite/client",
    replacement: path.resolve(appRoot, "../../packages/pite/src/client.ts"),
  },
  {
    find: "@eidos.space/pite/protocol",
    replacement: path.resolve(
      appRoot,
      "../../packages/pite/src/protocol/index.ts"
    ),
  },
  {
    find: "@eidos.space/pite/hosts",
    replacement: path.resolve(
      appRoot,
      "../../packages/pite/src/hosts/index.ts"
    ),
  },
  {
    find: "@eidos.space/pite",
    replacement: path.resolve(appRoot, "../../packages/pite/src/index.ts"),
  },
  {
    find: "@eidos.space/eidos-file/node-sqlite",
    replacement: path.resolve(
      appRoot,
      "./src/runtime/eidos-file-node-sqlite-entry.ts"
    ),
  },
  {
    find: "@eidos.space/eidos-file",
    replacement: path.resolve(
      appRoot,
      "./src/runtime/eidos-file-pure-entry.ts"
    ),
  },
]

export default defineConfig(({ mode, command }) => {
  const capturePort = process.env.EIDOS_LITE_CAPTURE_CDP_PORT
  if (
    capturePort &&
    (command !== "serve" ||
      !/^\d+$/.test(capturePort) ||
      Number(capturePort) < 1024 ||
      Number(capturePort) > 65535 ||
      !path.isAbsolute(process.env.EIDOS_LITE_DEV_USER_DATA ?? ""))
  ) {
    throw new Error(
      "Capture debugging requires a development server, a valid port and an isolated absolute EIDOS_LITE_DEV_USER_DATA"
    )
  }
  // Forward an explicit local SDK choice to Electron and its utility workers.
  // Keep local development configuration out of packaged builds.
  if (command === "serve") {
    const sdkPath = loadEnv(
      mode,
      appRoot,
      "EIDOS_LITE_GRAFT_SDK_PATH"
    ).EIDOS_LITE_GRAFT_SDK_PATH
    configureDevelopmentGraftSdk(process.env, sdkPath)
    // Only a launch with no external dev profile/switch may adopt the
    // `.env*` opt-in; an externally supplied profile never inherits it.
    if (
      process.env.EIDOS_LITE_DEV_USER_DATA === undefined &&
      process.env.EIDOS_LITE_DEV_USE_PI_PROVIDERS === undefined
    ) {
      const fileEnv = loadEnv(mode, appRoot, "EIDOS_LITE_DEV_")
      for (const key of [
        "EIDOS_LITE_DEV_USER_DATA",
        "EIDOS_LITE_DEV_USE_EIDOS_PROVIDERS",
      ] as const) {
        if (process.env[key] === undefined && fileEnv[key] !== undefined) {
          process.env[key] = fileEnv[key]
        }
      }
    }
  }
  const defaultEnvironment: EidosLiteEnvironmentName =
    mode === "eidos-production" || mode === "eidos-release"
      ? "production"
      : "staging"
  const graftSourceSnapshot =
    defaultEnvironment === "staging" &&
    readGraftSourceSnapshotPolicy(path.resolve(appRoot, "../.."))
  const environmentDefine = {
    __EIDOS_LITE_SPARK_PUBLIC_KEY__: JSON.stringify(
      resolveSparkPublicKey(defaultEnvironment).publicKey
    ),
    __EIDOS_LITE_DEFAULT_ENVIRONMENT__: JSON.stringify(defaultEnvironment),
    __EIDOS_LITE_UPDATES_ENABLED__: JSON.stringify(mode === "eidos-release"),
    __EIDOS_LITE_SOURCE_GRAFT_OVERRIDES__: JSON.stringify(command === "serve"),
    __EIDOS_LITE_GRAFT_SOURCE_SNAPSHOT__: JSON.stringify(graftSourceSnapshot),
  }

  return {
    define: environmentDefine,
    plugins: [
      {
        name: "lite-startup-shell",
        transformIndexHtml(html, context) {
          return path.resolve(context.filename) ===
            path.resolve(appRoot, "index.html")
            ? withStartupShell(html)
            : html
        },
      },
      react(),
      tailwindcss(),
      assertNoJsEidosRuntime(),
      electron({
        main: {
          ...(capturePort
            ? {
                onstart({ startup }) {
                  void startup([
                    ".",
                    "--no-sandbox",
                    `--remote-debugging-port=${capturePort}`,
                  ])
                },
              }
            : {}),
          entry: [
            "src/main/main.ts",
            "src/runtime/runtime-worker.ts",
            "src/runtime/plugin-decoder-worker.ts",
            "src/runtime/graft-worker.ts",
            "src/main/translation/translation-worker.ts",
          ],
          vite: {
            define: environmentDefine,
            plugins: [
              cleanElectronOutput(path.join(appRoot, "dist-electron")),
              assertNoJsEidosRuntime(),
              piWorker(),
              buildEnvironmentManifest(
                defaultEnvironment,
                graftSourceSnapshot,
                resolveSparkPublicKey(defaultEnvironment)
              ),
            ],
            resolve: { alias: aliases },
            build: {
              target: "node24",
              reportCompressedSize: false,
              rolldownOptions: {
                external: [
                  "esbuild",
                  "typescript",
                  "@eidos.space/graft",
                  "electron",
                  "koffi",
                  "node-pty",
                  "node:sqlite",
                ],
                output: {
                  format: "esm",
                  minify: command === "build",
                  chunkFileNames: (chunk) =>
                    chunk.name === "main"
                      ? "updater-[hash].js"
                      : "[name]-[hash].js",
                },
              },
            },
          },
        },
        preload: {
          input: "src/preload/preload.ts",
          vite: {
            define: environmentDefine,
            plugins: [assertNoJsEidosRuntime()],
            resolve: { alias: aliases },
            build: {
              target: "chrome150",
              reportCompressedSize: false,
              rolldownOptions: {
                external: ["electron"],
                output: {
                  format: "cjs",
                  minify: command === "build",
                  codeSplitting: false,
                  entryFileNames: "preload.js",
                },
              },
            },
          },
        },
      }),
    ],
    resolve: { alias: aliases, dedupe: ["react", "react-dom"] },
    optimizeDeps: {
      // The default scan only crawls the HTML shells, so deps used only by
      // lazily imported chunks (Agent, workbench, tree, diff worker) were
      // discovered mid-session; that re-optimization changes the deps
      // browserHash and already-loaded chunks then fail with 504 "Outdated
      // Optimize Dep". Warming the scanner with those lazy roots — plus the
      // shared UI index, which transitively pulls in its deps — makes the
      // first pass complete. Entries only feed the scanner; chunks stay lazy.
      entries: [
        "index.html",
        "file-properties.html",
        "src/renderer/agent/agent-panel.tsx",
        "src/renderer/space-file-tree.tsx",
        "src/renderer/version-text-diff-worker.ts",
        "src/renderer/eidos-file-workbench.tsx",
        "../../packages/eidos-file-ui/src/index.ts",
      ],
      include: [
        "react",
        "react-dom",
        "react/jsx-runtime",
        "react-dom/client",
        "@pierre/diffs",
        "@pierre/diffs/react",
        "@pierre/diffs/edit",
        "@pierre/trees/react",
        "@pierre/trees",
      ],
      exclude: ["electron"],
    },
    build: {
      target: "chrome150",
      reportCompressedSize: false,
      outDir: "dist",
      emptyOutDir: true,
      rolldownOptions: {
        output: {
          // Shared icons otherwise produce dozens of tiny file:// requests
          // while opening a window. Keep single-feature icons in lazy chunks.
          codeSplitting: {
            includeDependenciesRecursively: false,
            groups: [
              {
                name: "shared-icons",
                test: /[\\/]lucide-react[\\/]/,
                minShareCount: 2,
              },
            ],
          },
        },
        input: {
          main: path.join(appRoot, "index.html"),
          properties: path.join(appRoot, "file-properties.html"),
        },
      },
    },
    server: {
      host: "127.0.0.1",
      port: 5179,
      strictPort: true,
    },
  }
})
