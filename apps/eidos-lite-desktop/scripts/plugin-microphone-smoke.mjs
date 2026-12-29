import assert from "node:assert/strict"
import { spawn } from "node:child_process"
import fs from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { createRequire } from "node:module"
import { fileURLToPath } from "node:url"
import { build } from "esbuild"

const appRoot = fileURLToPath(new URL("../", import.meta.url))
const repositoryRoot = path.resolve(appRoot, "../..")
const keepTmp = process.argv.includes("--keep-tmp")
const verbose = process.argv.includes("--verbose")
const fullJson = process.argv.includes("--json")
const buildOnly = process.argv.includes("--build-only")

const evidenceDir = await fs.mkdtemp(
  path.join(os.tmpdir(), "eidos-plugin-mic-smoke-")
)

try {
  await fs.mkdir(path.join(evidenceDir, "user-data"), { recursive: true })
  await fs.mkdir(path.join(evidenceDir, "dist"), { recursive: true })
  await fs.writeFile(
    path.join(evidenceDir, "package.json"),
    JSON.stringify(
      {
        name: "eidos-plugin-microphone-smoke-fixture",
        private: true,
        type: "module",
        main: "main.js",
      },
      null,
      2
    )
  )

  await build({
    entryPoints: {
      main: path.join(
        appRoot,
        "scripts/fixtures/plugin-microphone-smoke-main.ts"
      ),
    },
    outdir: evidenceDir,
    bundle: true,
    platform: "node",
    format: "esm",
    target: "node24",
    banner: {
      js: "import { createRequire as pluginMicSmokeRequire } from 'node:module'; const require = pluginMicSmokeRequire(import.meta.url);",
    },
    alias: {
      "@eidos.space/plugin-runtime/sandbox": path.join(
        repositoryRoot,
        "packages/plugin-runtime/src/sandbox.ts"
      ),
      "@eidos.space/plugin-runtime/browser-bootstrap": path.join(
        repositoryRoot,
        "packages/plugin-runtime/src/browser-bootstrap.ts"
      ),
      "@eidos.space/plugin-sdk": path.join(
        repositoryRoot,
        "packages/plugin-sdk/src/index.ts"
      ),
    },
    external: ["electron"],
  })

  if (buildOnly) {
    console.info(
      JSON.stringify({
        status: "built",
        bundle: path.join(evidenceDir, "main.js"),
      })
    )
  } else {
    const electronBinary = createRequire(import.meta.url)("electron")
    const child = spawn(electronBinary, [evidenceDir], {
      cwd: appRoot,
      env: {
        ...process.env,
        ELECTRON_RUN_AS_NODE: "",
        EIDOS_PLUGIN_MIC_SMOKE_DIR: evidenceDir,
      },
      stdio: verbose ? "inherit" : ["ignore", "pipe", "pipe"],
    })

    let stdout = ""
    let stderr = ""
    if (!verbose) {
      child.stdout?.on("data", (chunk) => {
        stdout += String(chunk)
      })
      child.stderr?.on("data", (chunk) => {
        stderr += String(chunk)
      })
    }

    let timedOut = false
    const timeout = setTimeout(() => {
      timedOut = true
      child.kill("SIGKILL")
    }, 60_000)

    const exitCode = await new Promise((resolve, reject) => {
      child.once("error", reject)
      child.once("exit", (code) => resolve(code))
    })
    clearTimeout(timeout)

    const resultPath = path.join(evidenceDir, "result.json")
    let result = null
    try {
      result = JSON.parse(await fs.readFile(resultPath, "utf8"))
    } catch (error) {
      console.error("Failed to read smoke result.json:", error)
      if (stdout) console.error("STDOUT:\n", stdout)
      if (stderr) console.error("STDERR:\n", stderr)
      process.exitCode = 1
      throw error
    }

    if (fullJson) {
      console.info(JSON.stringify(result, null, 2))
    } else {
      console.info(
        JSON.stringify(
          {
            status: result.status,
            passedCount: result.passedCount,
            totalCount: result.totalCount,
            electronVersion: result.observations?.electronVersion,
            chromiumVersion: result.observations?.chromiumVersion,
            platform: result.observations?.platform,
            failures: result.failures,
            mismatches: result.mismatches,
            tests: (result.tests ?? []).map((t) => ({
              name: t.name,
              passed: t.passed,
              ...(t.error ? { error: t.error } : {}),
            })),
          },
          null,
          2
        )
      )
    }
    assert.equal(timedOut, false, "Plugin microphone smoke timed out")
    assert.equal(
      exitCode,
      0,
      `Plugin microphone smoke exited with code ${exitCode}${stderr ? `\nSTDERR:\n${stderr}` : ""}`
    )
    assert.equal(
      result.status,
      "passed",
      `Plugin microphone smoke failed: ${JSON.stringify(result.failures ?? [], null, 2)}`
    )
  }
} finally {
  if (keepTmp) {
    console.info(`Preserved temporary fixture dir: ${evidenceDir}`)
  } else {
    await fs.rm(evidenceDir, { recursive: true, force: true })
  }
}
