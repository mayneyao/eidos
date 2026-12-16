export type ProviderOption = {
  id: string
  name: string
  apiKey: boolean
  login?: "browser" | "device"
}
export type DevicePrompt = { host: string; code: string }
export type ProviderAction =
  | { type: "list" | "refresh" | "open-device" | "cancel" }
  | {
      type: "context"
      provider: string
      model: string
      tokens: number | null
      output?: number | null
      qwenThinking?: boolean
    }
  | { type: "image-model" | "classifier-model"; model: string | null }
  | { type: "login"; provider: string }
  | { type: "save"; provider: string; key: string }
  | { type: "custom"; baseUrl: string; model?: string; key: string }
  | { type: "verify"; provider: string }
  | { type: "test"; provider: string; model: string }
  | {
      type: "discover" | "remove" | "ignore" | "restore"
      provider: string
    }
export type ProviderSummary = {
  id: string
  name: string
  count: number
  models: string[]
  lastChat?: { model: string; at: number }
  local: boolean
  ignored?: boolean
  environment?: string
  source: "lite" | "pi" | "config"
  baseUrl?: string
  model?: string
  contexts?: {
    id: string
    automatic: number
    override?: number
    automaticOutput?: number
    output?: number
    qwenThinking?: boolean
  }[]
}
export type ProviderResult = {
  providers: ProviderSummary[]
  catalog?: ProviderOption[]
  imageModels?: string[]
  defaultImageModel?: string
  classifierModels?: string[]
  defaultClassifierModel?: string
  latencyMs?: number
  probe?:
    | "reachable"
    | "unsupported"
    | "auth"
    | "denied"
    | "missing"
    | "limited"
    | "server"
    | "timeout"
    | "network"
    | "rejected"
  error?:
    | "discovery"
    | "invalid"
    | "login"
    | "test"
    | "storage"
    | "busy"
    | "cancelled"
}
export type ProviderRequest = {
  type: "provider-settings"
  action: ProviderAction
  agentDir: string
  providerDirs: string[]
}
