import { readFileSync, statSync } from "node:fs"
import path from "node:path"
import { parse } from "yaml"

export function usesGraftSourceSnapshot(workspace, lite) {
  const version = lite.dependencies?.["@eidos.space/graft"]
  return (
    typeof version === "string" &&
    /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/.test(version) &&
    workspace.overrides?.["@eidos.space/graft"] ===
      `file:vendor/graft-e2ee/eidos.space-graft-${version}.tgz`
  )
}

export function readGraftSourceSnapshotPolicy(root) {
  return usesGraftSourceSnapshot(
    parse(readFileSync(path.join(root, "pnpm-workspace.yaml"), "utf8")),
    JSON.parse(
      readFileSync(
        path.join(root, "apps/eidos-lite-desktop/package.json"),
        "utf8"
      )
    )
  )
}

// A development .env file can outlive a temporary Graft checkout. Resolve the
// override before Electron forks so the main process and worker use one SDK.
export function configureDevelopmentGraftSdk(
  variables,
  configuredPath,
  warn = console.warn
) {
  const sdkPath = configuredPath?.trim()
  if (sdkPath && statSync(sdkPath, { throwIfNoEntry: false })) {
    variables.EIDOS_LITE_GRAFT_SDK_PATH = sdkPath
    return sdkPath
  }
  if (sdkPath) {
    warn(
      `[Lite] EIDOS_LITE_GRAFT_SDK_PATH does not exist (${sdkPath}). Using the installed Graft SDK.`
    )
  }
  delete variables.EIDOS_LITE_GRAFT_SDK_PATH
  return undefined
}
