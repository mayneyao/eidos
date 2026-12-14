export type ExtensionAction =
  | { type: "install"; spec: string }
  | { type: "update" | "uninstall"; name: string }
  | { type: "reload" }
  | { type: "developer"; enabled: boolean }
  | { type: "open-folder" }
  | { type: "toggle"; name: string; enabled: boolean }

export type ExtensionCapabilities = { tools: string[]; commands: string[] }
export type ExtensionInfo = {
  capabilities?: ExtensionCapabilities
  npm?: { name: string; version: string }
  name: string
  enabled: boolean
  unavailable: boolean
}

export type ExtensionList = {
  directory: string
  items: ExtensionInfo[]
  developerMode: boolean
}
