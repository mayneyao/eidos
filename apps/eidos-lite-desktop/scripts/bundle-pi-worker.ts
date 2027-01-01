import { build, type Plugin } from "esbuild"
import { readFile } from "node:fs/promises"
import path from "node:path"
import { fileURLToPath } from "node:url"

const appRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..")

// Lite production executes Eidos Files through the Rust runtime only. Route
// the worker bundle through the same Lite-private pure entries as the Vite
// production builds, so the JS runtime modules are structurally unreachable
// instead of relying on tree shaking alone. The signature scan after the
// build is the backstop (keep in sync with vite.config.ts).
const JS_RUNTIME_SIGNATURES = [
  "Runtime.create requires an empty database",
  "Eidos Runtime 1.0 is required",
  "Eidos File already exists:",
  "Eidos File not found:",
  "Cursor sort value is invalid",
  "Sort boundary is invalid",
]

const pureEidosFileEntry: Plugin = {
  name: "lite-pure-eidos-file-entry",
  // The default node host in the upstream barrel is unreachable from the
  // worker entry and is tree-shaken out; its imports keep the default
  // resolution so linking succeeds, and the signature scan below proves
  // none of it reaches the output.
  setup(builder) {
    builder.onResolve(
      { filter: /^@eidos\.space\/eidos-file\/node-sqlite$/ },
      (args) =>
        args.importer.includes("node-space-host")
          ? undefined
          : {
              path: path.join(
                appRoot,
                "src/runtime/eidos-file-node-sqlite-entry.ts"
              ),
            }
    )
    builder.onResolve({ filter: /^@eidos\.space\/eidos-file$/ }, (args) =>
      args.importer.includes("node-space-host")
        ? undefined
        : { path: path.join(appRoot, "src/runtime/eidos-file-pure-entry.ts") }
    )
  },
}

export async function bundlePiWorker(entry: string) {
  const result = await build({
    entryPoints: [entry],
    write: false,
    bundle: true,
    // Photon's CJS loader normally reads a sibling WASM file. The standalone
    // ESM worker has neither that file nor a CommonJS __dirname.
    loader: { ".wasm": "binary" },
    plugins: [
      pureEidosFileEntry,
      // The bundled worker cannot find Pi's own package.json at runtime:
      // Pi walks up from the bundle location onto the host app's
      // package.json, so its VERSION becomes the Lite version and pi.dev
      // rejects version-gated catalogs. Pin VERSION from the package
      // esbuild actually resolved (config.js sits in its dist/).
      {
        name: "pin-pi-version",
        setup(builder) {
          builder.onLoad(
            {
              filter:
                /[\\/]@earendil-works[\\/]pi-coding-agent[\\/]dist[\\/]config\.js$/,
            },
            async ({ path: configPath }) => {
              const pkg = JSON.parse(
                await readFile(
                  path.join(path.dirname(configPath), "..", "package.json"),
                  "utf8"
                )
              ) as { version?: unknown }
              if (typeof pkg.version !== "string" || !pkg.version)
                throw Error(`Unexpected Pi package.json for ${configPath}`)
              const source = await readFile(configPath, "utf8")
              const contents = source.replace(
                /^export const VERSION = pkg\.version \|\| "0\.0\.0";$/m,
                `export const VERSION = ${JSON.stringify(pkg.version)};`
              )
              if (contents === source)
                throw Error("Unexpected Pi VERSION export")
              return { contents, loader: "js" }
            }
          )
        },
      },
      {
        name: "inline-photon",
        setup(builder) {
          builder.onLoad(
            { filter: /[\\/]photon-node[\\/]photon_rs\.js$/ },
            async ({ path }) => {
              const source = await readFile(path, "utf8")
              const contents = source.replace(
                /const path = require\('path'\)\.join\(__dirname, 'photon_rs_bg\.wasm'\);\s*const bytes = require\('fs'\)\.readFileSync\(path\);/,
                "const bytes = require('./photon_rs_bg.wasm');"
              )
              if (contents === source)
                throw Error("Unexpected Photon WASM loader")
              return { contents, loader: "js" }
            }
          )
        },
      },
    ],
    metafile: true,
    format: "esm",
    target: "node24",
    // Use Pi's embedded Jiti transformer and SDK aliases in the standalone worker.
    define: { PI_BUNDLED_NODE: "true" },
    platform: "node",
    minify: true,
    banner: {
      js: 'import {createRequire as createPiRequire} from "node:module"; const require=createPiRequire(import.meta.url);',
    },
  })
  for (const output of result.outputFiles) {
    for (const signature of JS_RUNTIME_SIGNATURES) {
      if (output.text.includes(signature)) {
        throw Error(
          `JS Eidos File Runtime signature "${signature}" in bundled worker; ` +
            `Lite production must use the Rust runtime via the pure eidos-file entry`
        )
      }
    }
  }
  return result
}
