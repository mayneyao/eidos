import { homedir } from "node:os"
import { join } from "node:path"
import type { DevicePrompt } from "../../protocol/schema"
import type { AuthDirectories, AuthHost } from "../auth-host"

export interface LocalAuthHostOptions {
  homeDir: string
  providerDirs?: string[]
  sharedSkillsDir?: string
  onOpenExternalUrl?: (url: string) => Promise<void>
  onDevicePrompt?: (prompt: DevicePrompt) => Promise<void>
  onProvidersChanged?: () => void
}

export class LocalAuthHost implements AuthHost {
  private readonly agentDir: string
  private readonly providerDirs: string[]
  private readonly sharedSkillsDir?: string

  constructor(private readonly options: LocalAuthHostOptions) {
    this.agentDir = join(options.homeDir, "agent")
    const piDir =
      process.env.PI_CODING_AGENT_DIR || join(homedir(), ".pi", "agent")
    this.providerDirs = options.providerDirs ?? [this.agentDir, piDir]
    this.sharedSkillsDir =
      options.sharedSkillsDir ?? join(homedir(), ".agents", "skills")
  }

  async getDirectories(): Promise<AuthDirectories> {
    return {
      agentDir: this.agentDir,
      providerDirs: this.providerDirs,
      sharedSkillsDir: this.sharedSkillsDir,
    }
  }

  async openExternalUrl(url: string): Promise<void> {
    if (this.options.onOpenExternalUrl) {
      await this.options.onOpenExternalUrl(url)
      return
    }
    process.stderr.write(`[pite] Open login URL: ${url}\n`)
  }

  async presentDevicePrompt(prompt: DevicePrompt): Promise<void> {
    if (this.options.onDevicePrompt) {
      await this.options.onDevicePrompt(prompt)
      return
    }
    process.stderr.write(
      `[pite] Device login (${prompt.provider}): open ${prompt.verificationUri} and enter code ${prompt.code}\n`
    )
  }

  notifyProvidersChanged(): void {
    this.options.onProvidersChanged?.()
  }
}
