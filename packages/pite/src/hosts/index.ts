export * from "./approval-host"
export * from "./auth-host"
export * from "./plugin-build-host"
export * from "./space-host"
export * from "./defaults/local-auth-host"
export * from "./defaults/node-space-host"
export * from "./defaults/policy-approval-host"

import type { ApprovalHost } from "./approval-host"
import type { AuthHost } from "./auth-host"
import type { PluginBuildHost } from "./plugin-build-host"
import type { SpaceHost } from "./space-host"

export interface PiteHosts {
  space?: SpaceHost
  approval: ApprovalHost
  auth: AuthHost
  pluginBuild?: PluginBuildHost
}
