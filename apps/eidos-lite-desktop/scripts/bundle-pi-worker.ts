import { build } from "esbuild"
import { readFile } from "node:fs/promises"
import path from "node:path"

export function bundlePiWorker(entry: string) {
  return build({
    entryPoints: [entry],
    write: false,
    bundle: true,
    // Photon's CJS loader normally reads a sibling WASM file. The standalone
    // ESM worker has neither that file nor a CommonJS __dirname.
    loader: { ".wasm": "binary" },
    plugins: [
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
}
