import type { DevicePrompt } from "../protocol/schema"

export interface AuthDirectories {
  agentDir: string
  providerDirs: string[]
  sharedSkillsDir?: string
}

export interface AuthHost {
  getDirectories(): Promise<AuthDirectories>
  openExternalUrl(url: string): Promise<void>
  presentDevicePrompt(prompt: DevicePrompt): Promise<void>
  promptManualCode?(prompt: {
    provider: string
    message: string
    signal?: AbortSignal
  }): Promise<string>
  notifyProvidersChanged?(): void
}
