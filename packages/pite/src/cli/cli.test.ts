import { spawn } from "node:child_process"
import { mkdir, mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { dirname, join, resolve } from "node:path"
import { fileURLToPath } from "node:url"
import { afterEach, beforeEach, describe, expect, it } from "vitest"

const here = dirname(fileURLToPath(import.meta.url))
const cliBin = resolve(here, "../../dist/cli.mjs")

function runCli(
  args: string[],
  env: Record<string, string>
): Promise<{ code: number | null; stdout: string; stderr: string }> {
  return new Promise((resolvePromise, reject) => {
    const child = spawn(process.execPath, [cliBin, ...args], {
      env: { ...process.env, ...env },
      stdio: ["ignore", "pipe", "pipe"],
    })
    let stdout = ""
    let stderr = ""
    child.stdout.setEncoding("utf8")
    child.stderr.setEncoding("utf8")
    child.stdout.on("data", (d) => (stdout += d))
    child.stderr.on("data", (d) => (stderr += d))
    child.on("error", reject)
    child.on("close", (code) => resolvePromise({ code, stdout, stderr }))
  })
}

describe("pite non-interactive CLI", () => {
  let rootDir: string
  let homeDir: string

  beforeEach(async () => {
    rootDir = await mkdtemp(join(tmpdir(), "pite-cli-test-"))
    homeDir = join(rootDir, "home")
    await mkdir(homeDir, { recursive: true })
  })

  afterEach(async () => {
    await rm(rootDir, { recursive: true, force: true })
  })

  it("prints help and explicitly does not include a TUI", async () => {
    const res = await runCli(["--help"], { PITE_HOME: homeDir })
    expect(res.code).toBe(0)
    expect(res.stdout).toContain("app-server")
    expect(res.stdout).toContain("exec")
    expect(res.stdout).toContain("no TUI")
    expect(res.stdout).not.toContain("project")
  })

  it("lists threads with pure JSON on stdout", async () => {
    const threadsRes = await runCli(
      ["--home", homeDir, "--json", "thread", "list"],
      { PITE_HOME: homeDir }
    )
    expect(threadsRes.code).toBe(0)
    expect(JSON.parse(threadsRes.stdout)).toEqual({ threads: [] })
  })

  it("returns exit code 3 on invalid CLI usage", async () => {
    const res = await runCli(["--home", homeDir, "exec", "--json"], {
      PITE_HOME: homeDir,
    })
    expect(res.code).toBe(3)
  })

  it("serves bidirectional JSON-RPC over app-server --stdio and shuts down cleanly", async () => {
    const child = spawn(
      process.execPath,
      [cliBin, "--home", homeDir, "app-server", "--stdio"],
      {
        env: { ...process.env, PITE_HOME: homeDir },
        stdio: ["pipe", "pipe", "pipe"],
      }
    )
    const exitPromise = new Promise<number | null>((resolveExit) => {
      child.once("close", resolveExit)
    })

    const lines: string[] = []
    let buffer = ""
    const waitForLine = (count: number) =>
      new Promise<string>((resolveLine, rejectLine) => {
        const timer = setTimeout(
          () =>
            rejectLine(new Error("Timed out waiting for app-server stdout")),
          5000
        )
        const check = () => {
          if (lines.length >= count) {
            clearTimeout(timer)
            resolveLine(lines[count - 1]!)
          } else {
            setTimeout(check, 10)
          }
        }
        check()
      })

    child.stdout.setEncoding("utf8")
    child.stdout.on("data", (chunk: string) => {
      buffer += chunk
      let idx = buffer.indexOf("\n")
      while (idx !== -1) {
        const line = buffer.slice(0, idx).trim()
        buffer = buffer.slice(idx + 1)
        if (line) lines.push(line)
        idx = buffer.indexOf("\n")
      }
    })

    child.stdin.write(
      JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "initialize",
        params: { clientInfo: { name: "cli-test", version: "1.0.0" } },
      }) + "\n"
    )
    const initLine = await waitForLine(1)
    const initMsg = JSON.parse(initLine) as {
      id: number
      result: { serverInfo: { name: string } }
    }
    expect(initMsg.id).toBe(1)
    expect(initMsg.result.serverInfo.name).toBe("pite-app-server")

    child.stdin.write(
      JSON.stringify({
        jsonrpc: "2.0",
        id: 2,
        method: "server/shutdown",
        params: {},
      }) + "\n"
    )
    const shutdownLine = await waitForLine(2)
    const shutdownMsg = JSON.parse(shutdownLine) as {
      id: number
      result: { ok: boolean }
    }
    expect(shutdownMsg.result.ok).toBe(true)

    const exitCode = await exitPromise
    expect(exitCode).toBe(0)
  })
})
