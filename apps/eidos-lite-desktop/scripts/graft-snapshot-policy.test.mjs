import assert from "node:assert/strict"
import test from "node:test"
import {
  configureDevelopmentGraftSdk,
  usesGraftSourceSnapshot,
} from "./graft-snapshot-policy.mjs"

const lite = { dependencies: { "@eidos.space/graft": "0.3.30" } }

test("only the explicit matching vendored SDK enables source preparation", () => {
  assert.equal(
    usesGraftSourceSnapshot(
      {
        overrides: {
          "@eidos.space/graft":
            "file:vendor/graft-e2ee/eidos.space-graft-0.3.30.tgz",
        },
      },
      lite
    ),
    true
  )
  for (const override of [
    undefined,
    "0.3.32",
    "file:vendor/graft-e2ee/eidos.space-graft-0.3.29.tgz",
    "file:/tmp/graft.tgz",
    "link:../graft/packages/graft-sdk",
  ]) {
    assert.equal(
      usesGraftSourceSnapshot(
        { overrides: { "@eidos.space/graft": override } },
        lite
      ),
      false
    )
  }
  assert.equal(usesGraftSourceSnapshot({}, lite), false)
})

test("drops a stale development SDK path before spawning Graft workers", () => {
  const missing = `${import.meta.filename}.missing`
  const variables = { EIDOS_LITE_GRAFT_SDK_PATH: missing }
  const warnings = []
  assert.equal(
    configureDevelopmentGraftSdk(variables, missing, (message) =>
      warnings.push(message)
    ),
    undefined
  )
  assert.equal("EIDOS_LITE_GRAFT_SDK_PATH" in variables, false)
  assert.equal(warnings.length, 1)
  assert.match(warnings[0], /installed Graft SDK/)
})

test("keeps an available SDK override and clears it when removed", () => {
  const variables = {}
  const sdkPath = import.meta.dirname
  assert.equal(configureDevelopmentGraftSdk(variables, ` ${sdkPath} `), sdkPath)
  assert.equal(variables.EIDOS_LITE_GRAFT_SDK_PATH, sdkPath)
  assert.equal(configureDevelopmentGraftSdk(variables, ""), undefined)
  assert.equal("EIDOS_LITE_GRAFT_SDK_PATH" in variables, false)
})
