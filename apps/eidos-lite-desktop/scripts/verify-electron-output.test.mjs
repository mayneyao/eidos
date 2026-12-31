import assert from "node:assert/strict"
import { execFile } from "node:child_process"
import fs from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import test from "node:test"
import { promisify } from "node:util"
import { fileURLToPath } from "node:url"

const execute = promisify(execFile)
const verifier = fileURLToPath(
  new URL("./verify-electron-output.mjs", import.meta.url)
)

// A clean output contract, including both overlapping automatic-sync names.
const cleanOutput = [
  "contracts.ts",
  "eidos-lite-build-environment.json",
  "graft-sdk-build-policy.json",
  "spark-key-build-policy.json",
  "graft-worker.js",
  "main.js",
  "plugin-decoder-worker.js",
  "preload.js",
  "site-link-preload.cjs",
  "runtime-worker.js",
  "pite-worker.js",
  "translation-worker.js",
  "skills/plugin/SKILL.md",
  "skills/plugin/references/eidos-files.md",
  "skills/plugin/references/models.md",
  "skills/eidos/SKILL.md",
  "skills/skill-creator/SKILL.md",
  "skills/hexis/SKILL.md",
  "pite-skills/plugin/SKILL.md",
  "pite-skills/plugin/references/eidos-files.md",
  "pite-skills/plugin/references/models.md",
  "pite-skills/eidos/SKILL.md",
  "pite-skills/skill-creator/SKILL.md",
  "pite-skills/hexis/SKILL.md",
  "application-Ab-cD_e1.js",
  "automatic-sync-CtpZ3yCv.js",
  "automatic-sync-electron-smoke-DDe-8k5k.js",
  "compiler-d-fxUvkQ.js",
  "contracts-AbCdEf12.js",
  "manifest-AbCdEf12.js",
  "calendar-day-DPtVAkaT.js",
  "calendar-query-upgrade-B7TVycuM.js",
  "calendar-window-Cyo1wgpJ.js",
  "file-values-BSkbRnkg.js",
  "lite-csv-native-Cq6wzz6y.js",
  "read-trace-AbCdEf12.js",
  "dist-DpwEI01X.js",
  "encrypted-staging-smoke-T5mogOX5.js",
  "i18n-C4uJzVls.js",
  "inference-AbCdEf12.js",
  "node-sqlite-9uYs6aKA.js",
  "logging-BbWfH-XV.js",
  "package-CLObI5_8.js",
  "packaged-smoke-B5KS3Cg2.js",
  "packaged-startup-smoke-DtIjMns5.js",
  "markdown-link-maintenance-rynPN3Tf.js",
  "text-file-preview-D9Vl0b99.js",
  "eidos-file-runtime-BQI7sTjd.js",
  "file-metadata-ClTCE5Ey.js",
  "filemeta-DVJGA5k4.js",
  "lib-BbHDWYRm.js",
  "markdown-link-batch-CXb4AGSb.js",
  "plugin-file-mutations-CCCDorUg.js",
  "rolldown-runtime-C6GIJ8is.js",
  "rpc-Dd1a7k76.js",
  "runtime-AbCdEf12.js",
  "runtime-service-CwmtgL6b.js",
  "space-paths-BmPaz0yN.js",
  "vtab-resolver-Ce6ovDK6.js",
  "runtime-pool-CiiJNRl-.js",
  "space-clone-coordinator-Ds_y1Tuc.js",
  "space-session-rDeCYcDa.js",
  "sync-encryption-RAQwfjNc.js",
  "sync-failure-CAbpkW5V.js",
  "terminal-session-manager-vRR-eJDP.js",
  "text-draft-copy-DQ1WpnrY.js",
  "updater-yGbt3M84.js",
]

async function fixture(t) {
  const root = await fs.mkdtemp(
    path.join(os.tmpdir(), "eidos-electron-output-")
  )
  t.after(() => fs.rm(root, { recursive: true, force: true }))
  await Promise.all(
    cleanOutput.map(async (name) => {
      await fs.mkdir(path.dirname(path.join(root, name)), { recursive: true })
      await fs.writeFile(path.join(root, name), "")
    })
  )
  return root
}

async function rejectsOutput(root, expected) {
  await assert.rejects(execute(process.execPath, [verifier, root]), (error) => {
    assert.equal(error.code, 1)
    for (const pattern of Array.isArray(expected) ? expected : [expected]) {
      assert.match(error.stderr, pattern)
    }
    return true
  })
}

test("accepts the exact main/worker/preload outputs and the new split chunks", async (t) => {
  const root = await fixture(t)
  const result = await execute(process.execPath, [verifier, root])
  assert.equal(
    result.stdout.trim(),
    `Verified clean Eidos Lite Electron output (${cleanOutput.length} files).`
  )
})

test("rejects arbitrary JavaScript chunks and standalone smoke fixture entries", async (t) => {
  const root = await fixture(t)
  for (const name of [
    "unknown-ABCDEFGH.js",
    "automatic-sync-electron-main-ABCDEFGH.js",
    "automatic-sync-electron-smoke.js",
  ]) {
    await fs.writeFile(path.join(root, name), "")
  }
  await rejectsOutput(root, [
    /unexpected outputs:.*unknown-ABCDEFGH\.js/,
    /unexpected outputs:.*automatic-sync-electron-main-ABCDEFGH\.js/,
    /unexpected outputs:.*automatic-sync-electron-smoke\.js/,
  ])
})

test("rejects stale duplicates of a known chunk", async (t) => {
  const root = await fixture(t)
  await fs.writeFile(path.join(root, "automatic-sync-ABCDEFGH.js"), "")
  await rejectsOutput(
    root,
    /expected exactly one automatic-sync chunk, found 2/
  )
})

test("requires every known split chunk rather than accepting only its longer smoke prefix", async (t) => {
  const root = await fixture(t)
  await fs.unlink(path.join(root, "automatic-sync-CtpZ3yCv.js"))
  await rejectsOutput(
    root,
    /expected exactly one automatic-sync chunk, found 0/
  )
})

test("rejects a malformed hash instead of accepting a name-prefix wildcard", async (t) => {
  const root = await fixture(t)
  await fs.rename(
    path.join(root, "sync-failure-CAbpkW5V.js"),
    path.join(root, "sync-failure-not-a-build-hash.js")
  )
  await rejectsOutput(root, /expected exactly one sync-failure chunk, found 0/)
})

test("still requires the fixed worker entries and rejects non-file outputs", async (t) => {
  const root = await fixture(t)
  await fs.unlink(path.join(root, "graft-worker.js"))
  await fs.mkdir(path.join(root, "fixtures"))
  await rejectsOutput(root, [
    /unexpected non-file outputs: fixtures/,
    /missing fixed output: graft-worker\.js/,
  ])
})

test("requires every bundled skill reference and rejects extra skill content", async (t) => {
  const root = await fixture(t)
  await fs.unlink(path.join(root, "skills/plugin/references/eidos-files.md"))
  await fs.writeFile(path.join(root, "skills/plugin/references/extra.md"), "")
  await fs.mkdir(path.join(root, "skills/plugin/scripts"))
  await rejectsOutput(root, [
    /missing fixed output: skills\/plugin\/references\/eidos-files\.md/,
    /unexpected non-file outputs: skills\/plugin\/scripts/,
    /unexpected outputs: skills\/plugin\/references\/extra\.md/,
  ])
})

test("requires the Pite worker skill bundle separately from legacy skills", async (t) => {
  const root = await fixture(t)
  await fs.unlink(path.join(root, "pite-skills/eidos/SKILL.md"))
  await rejectsOutput(
    root,
    /missing fixed output: pite-skills\/eidos\/SKILL\.md/
  )
})

test("rejects stale chunks renamed away in the current build", async (t) => {
  const root = await fixture(t)
  await fs.writeFile(path.join(root, "query-ABCDEFGH.js"), "")
  await rejectsOutput(root, /unexpected outputs:.*query-ABCDEFGH\.js/)
})

test("accepts output without the legacy JavaScript-runtime chunks", async (t) => {
  const root = await fixture(t)
  await fs.unlink(path.join(root, "runtime-AbCdEf12.js"))
  await fs.unlink(path.join(root, "runtime-service-CwmtgL6b.js"))
  await fs.unlink(path.join(root, "node-sqlite-9uYs6aKA.js"))
  const result = await execute(process.execPath, [verifier, root])
  assert.equal(
    result.stdout.trim(),
    `Verified clean Eidos Lite Electron output (${cleanOutput.length - 3} files).`
  )
})

test("rejects stale duplicates of an optional JavaScript-runtime chunk", async (t) => {
  const root = await fixture(t)
  await fs.writeFile(path.join(root, "runtime-ABCDEFGH.js"), "")
  await rejectsOutput(root, /expected at most one runtime chunk, found 2/)
})

test("accepts Lite pure-entry shim chunks", async (t) => {
  const root = await fixture(t)
  await fs.writeFile(path.join(root, "eidos-file-pure-entry-ABCDEFGH.js"), "")
  await fs.writeFile(
    path.join(root, "eidos-file-node-sqlite-entry-ABCDEFGH.js"),
    ""
  )
  const result = await execute(process.execPath, [verifier, root])
  assert.equal(
    result.stdout.trim(),
    `Verified clean Eidos Lite Electron output (${cleanOutput.length + 2} files).`
  )
})

test("rejects JavaScript Eidos File Runtime signatures surviving minification", async (t) => {
  const root = await fixture(t)
  await fs.writeFile(
    path.join(root, "runtime-AbCdEf12.js"),
    "Runtime.create requires an empty database"
  )
  await fs.writeFile(
    path.join(root, "node-sqlite-9uYs6aKA.js"),
    "Eidos File not found: x.eidos; Cursor sort value is invalid"
  )
  await rejectsOutput(root, [
    /unexpected JS Eidos File Runtime signature in runtime-AbCdEf12\.js: Runtime\.create requires an empty database/,
    /unexpected JS Eidos File Runtime signature in node-sqlite-9uYs6aKA\.js: Eidos File not found:/,
    /unexpected JS Eidos File Runtime signature in node-sqlite-9uYs6aKA\.js: Cursor sort value is invalid/,
  ])
})

test("accepts generic Lite error strings that are not JS Runtime signatures", async (t) => {
  const root = await fixture(t)
  await fs.writeFile(
    path.join(root, "runtime-pool-CiiJNRl-.js"),
    "Not a SQLite file: x.eidos; Runtime closed during snapshot wait; EidosFileRuntimeError"
  )
  const result = await execute(process.execPath, [verifier, root])
  assert.equal(
    result.stdout.trim(),
    `Verified clean Eidos Lite Electron output (${cleanOutput.length} files).`
  )
})
