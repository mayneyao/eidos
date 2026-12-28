import assert from "node:assert/strict"
import fs from "node:fs"
import test from "node:test"
import { parse } from "yaml"

const workflow = (name) =>
  parse(
    fs.readFileSync(
      new URL(`../../../.github/workflows/${name}`, import.meta.url),
      "utf8"
    )
  )
const release = workflow("build-and-release-eidos-lite.yml")
const mac = workflow("build-lite-macos-x64.yml")
const builder = JSON.parse(
  fs.readFileSync(new URL("../electron-builder.json", import.meta.url), "utf8")
)

test("release waits for final DMG blockmaps and checksums both macOS payloads", () => {
  assert.deepEqual(builder.mac.target, ["dmg", "zip"])
  assert.equal(builder.mac.notarize, true)
  assert.equal(builder.dmg.writeUpdateInfo, false)
  assert.equal(
    builder.artifactBuildCompleted,
    "./scripts/finalize-macos-dmg.mjs"
  )
  const prepare = release.jobs.release.steps.find(
    (step) => step.id === "release"
  )
  assert.match(prepare.run, /for architecture in arm64 x64; do/)
  assert.match(prepare.run, /for extension in dmg zip; do/)
  assert.match(prepare.run, /\$\{architecture\}\.\$\{extension\}\.blockmap/)
  assert.match(prepare.run, /sha256sum --check --strict SHA256SUMS/)
})

test("publication waits for both the ARM x64 build and Intel acceptance", () => {
  assert.ok(release.jobs.release.needs.includes("build-mac-x64"))
  const caller = release.jobs["build-mac-x64"]
  assert.equal(caller.needs, "verify")
  assert.equal(caller.uses, "./.github/workflows/build-lite-macos-x64.yml")
  assert.equal(mac.jobs["cross-build"]["runs-on"], "macos-15")
  assert.equal(mac.jobs["intel-validation"]["runs-on"], "macos-15-intel")
  assert.equal(mac.jobs["intel-validation"].needs, "cross-build")
  assert.equal(mac.jobs["intel-validation"].if, undefined)
  assert.ok(
    !release.jobs.build.strategy.matrix.include.some(
      (entry) => entry.platform === "mac" && entry.architecture === "x64"
    )
  )
})

test("Intel validates this run's exact artifact and source, never an older build", () => {
  const upload = mac.jobs["cross-build"].steps.find((step) =>
    step.uses?.startsWith("actions/upload-artifact@")
  )
  const download = mac.jobs["intel-validation"].steps.find((step) =>
    step.uses?.startsWith("actions/download-artifact@")
  )
  assert.equal(upload.with.name, "lite-mac-x64")
  assert.equal(download.with.name, upload.with.name)
  assert.equal(download.with["run-id"], undefined)
  assert.match(upload.with.path, /latest-mac\.yml/)
  assert.match(upload.with.path, /blockmap/)
  for (const job of Object.values(mac.jobs)) {
    const checkout = job.steps.find((step) =>
      step.uses?.startsWith("actions/checkout@")
    )
    assert.equal(checkout.with?.ref, undefined)
    assert.notEqual(job["continue-on-error"], true)
    for (const step of job.steps)
      assert.notEqual(step["continue-on-error"], true)
  }
})

test("manual candidate workflow has no publisher and retains native acceptance", () => {
  assert.ok(Object.hasOwn(mac.on, "workflow_dispatch"))
  assert.equal(mac.permissions.contents, "read")
  assert.deepEqual(Object.keys(mac.jobs).sort(), [
    "cross-build",
    "intel-validation",
  ])
  const commands = mac.jobs["intel-validation"].steps
    .map((step) => step.run ?? "")
    .join("\n")
  for (const expected of [
    "encrypted-graft-host.local.integration.test.ts",
    "packages/plugin-sandbox/tests/smoke.py",
    "packaged-smoke.mjs",
    "installed-upgrade-smoke.mjs",
  ])
    assert.ok(commands.includes(expected), expected)
  assert.match(commands, /GITHUB_REF_NAME#lite-v/)
})

test("Intel packaging verifies the target Koffi binary used for exclusive file moves", () => {
  const crossBuild = mac.jobs["cross-build"].steps.find(
    (step) => step.name === "Package, sign and notarize x64"
  )
  const nativeBuild = release.jobs.build.steps.find(
    (step) => step.name === "Build signed and notarized macOS release"
  )
  const packageCommand =
    "pnpm --filter @eidos.space/eidos-lite-desktop exec node scripts/package-macos-release.mjs"
  assert.ok(crossBuild.run.includes(packageCommand))
  assert.ok(nativeBuild.run.includes(packageCommand))
  const verify = mac.jobs["cross-build"].steps.find(
    (step) => step.name === "Verify the signed target bundle"
  )
  assert.match(verify.run, /koffi-darwin-x64\/darwin_x64\/koffi\.node/)
  assert.match(verify.run, /lipo "\$koffi" -verify_arch x86_64/)
  assert.match(
    verify.run,
    /lipo "\$app\/Contents\/Resources\/asr\/eidos-asr\.node" -verify_arch x86_64/
  )
  const crossCompile = mac.jobs["cross-build"].steps.find((step) =>
    step.run?.includes("prepare-asr.mjs x86_64-apple-darwin")
  )
  assert.ok(crossCompile, "x64 cross-build prepares the ASR addon")
  assert.match(
    crossCompile.run,
    /lipo apps\/eidos-lite-desktop\/resources\/asr\/eidos-asr\.node -verify_arch x86_64/
  )
})
