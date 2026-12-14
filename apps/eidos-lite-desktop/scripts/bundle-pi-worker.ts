import { build } from "esbuild"
import { readFile } from "node:fs/promises"

export function bundlePiWorker(entry: string) {
  return build({
    entryPoints: [entry],
    write: false,
    bundle: true,
    // Photon's CJS loader normally reads a sibling WASM file. The standalone
    // ESM worker has neither that file nor a CommonJS __dirname.
    loader: { ".wasm": "binary" },
    plugins: [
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
