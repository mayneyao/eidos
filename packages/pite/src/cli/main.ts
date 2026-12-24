import { createHash } from "node:crypto"
import { readFile, stat, writeFile } from "node:fs/promises"
import { basename, resolve } from "node:path"
import { parseArgs } from "node:util"
import { PiteEngine } from "../engine/pite-engine"
import { LocalAuthHost } from "../hosts/defaults/local-auth-host"
import { NodeSpaceHost } from "../hosts/defaults/node-space-host"
import {
  PolicyApprovalHost,
  type PolicyApprovalMode,
} from "../hosts/defaults/policy-approval-host"
import type {
  ContextReference,
  MediaRef,
  PiThinking,
  SpaceAccessMode,
  Turn,
} from "../protocol/schema"
import { PiteAppServer } from "../server/app-server"
import { listenUnixSocket } from "../server/transport-socket"
import { createStdioTransport } from "../server/transport-stdio"

export const EXIT_OK = 0
export const EXIT_FAILED = 1
export const EXIT_DENIED = 2
export const EXIT_USAGE = 3
export const EXIT_TIMEOUT = 124

const HELP_TEXT = `pite — Headless Eidos Pite Engine CLI (non-interactive, no TUI)

Usage:
  pite [--home <dir>] [--json] <command> [options]

Commands:
  app-server    Start bidirectional JSON-RPC 2.0 server (--stdio | --socket <path>)
  run           Run a single non-interactive prompt (streaming text to stdout)
  exec          Scriptable non-interactive execution (--json NDJSON, deterministic exit codes)
  thread        Manage threads (list | show | search | archive | delete)
  auth          Manage provider credentials (list | set-key | login | remove | verify | test)
  skills        List or toggle skills (list | enable | disable)
  extensions    List or manage extensions (list | install | enable | disable | remove)
`

async function readStdinText(): Promise<string> {
  const chunks: Buffer[] = []
  for await (const chunk of process.stdin) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk))
  }
  return Buffer.concat(chunks).toString("utf8")
}

function parseReference(raw: string): ContextReference {
  const pathPart = raw.startsWith("space:") ? raw.slice("space:".length) : raw
  return { kind: "space", path: pathPart }
}

function spaceIdForPath(rootPath: string): string {
  return (
    "space_" +
    createHash("sha256").update(resolve(rootPath)).digest("hex").slice(0, 16)
  )
}

async function createCliEngine(opts: {
  homeDir?: string
  approval?: PolicyApprovalMode
  spacePath?: string
  spaceReadOnly?: boolean
  maxThreads?: number
}): Promise<{ engine: PiteEngine; spaceId?: string }> {
  const approval = new PolicyApprovalHost(opts.approval ?? "fail")
  let spaceId: string | undefined
  const engine = new PiteEngine({
    homeDir: opts.homeDir,
    maxConcurrentThreads: opts.maxThreads,
    hosts: {
      approval,
      auth: new LocalAuthHost({
        homeDir:
          opts.homeDir ??
          process.env.PITE_HOME ??
          process.env.EIDOS_HOME ??
          resolve(process.env.HOME ?? ".", ".eidos"),
      }),
    },
  })
  if (opts.spacePath) {
    const abs = resolve(opts.spacePath)
    const info = await stat(abs).catch(() => null)
    if (!info?.isDirectory()) {
      throw new CliUsageError(`Space directory not found: ${opts.spacePath}`)
    }
    spaceId = spaceIdForPath(abs)
    const spaceHost = new NodeSpaceHost(engine.blobStore, [
      {
        spaceId,
        rootPath: abs,
        name: basename(abs),
        readOnly: opts.spaceReadOnly,
      },
    ])
    engine.hosts.space = spaceHost
  }
  return { engine, spaceId }
}

class CliUsageError extends Error {
  constructor(message: string) {
    super(message)
    this.name = "CliUsageError"
  }
}

async function handleAppServer(
  args: string[],
  globalHome?: string
): Promise<number> {
  const { values } = parseArgs({
    args,
    allowPositionals: false,
    options: {
      stdio: { type: "boolean" },
      socket: { type: "string" },
      "max-threads": { type: "string" },
      space: { type: "string" },
      help: { type: "boolean" },
    },
  })
  if (values.help) {
    process.stdout.write(
      "Usage: pite app-server [--stdio | --socket <path>] [--space <dir>] [--max-threads <n>]\n"
    )
    return EXIT_OK
  }
  if (values.stdio && values.socket) {
    throw new CliUsageError("Pass either --stdio or --socket, not both")
  }
  const maxThreads = values["max-threads"]
    ? Number(values["max-threads"])
    : undefined
  if (
    maxThreads !== undefined &&
    (!Number.isInteger(maxThreads) || maxThreads < 1)
  ) {
    throw new CliUsageError("--max-threads must be a positive integer")
  }
  const { engine } = await createCliEngine({
    homeDir: globalHome,
    spacePath: values.space,
    maxThreads,
  })
  let resolveDone!: () => void
  const done = new Promise<void>((resolvePromise) => {
    resolveDone = resolvePromise
  })

  if (values.socket) {
    let socketHandle: Awaited<ReturnType<typeof listenUnixSocket>> | undefined
    const server = new PiteAppServer(engine, {
      onShutdownRequested: async () => {
        await socketHandle?.close()
        await server.close()
        resolveDone()
      },
    })
    socketHandle = await listenUnixSocket(values.socket, (transport) => {
      server.attach(transport)
    })
    process.stderr.write(`[pite] app-server listening on ${values.socket}\n`)
    const onSignal = () => {
      void (async () => {
        await engine.shutdown()
        await socketHandle?.close()
        await server.close()
        resolveDone()
      })()
    }
    process.once("SIGINT", onSignal)
    process.once("SIGTERM", onSignal)
    try {
      await done
    } finally {
      process.off("SIGINT", onSignal)
      process.off("SIGTERM", onSignal)
    }
    return EXIT_OK
  }

  const transport = createStdioTransport(process.stdin, process.stdout)
  const server = new PiteAppServer(engine, {
    onShutdownRequested: async () => {
      await server.close()
      process.stdin.pause()
      process.stdin.destroy()
      resolveDone()
    },
  })
  server.attach(transport)
  transport.onClose(() => {
    void server
      .close()
      .then(() => engine.shutdown())
      .finally(() => resolveDone())
  })
  await done
  return EXIT_OK
}

async function handleRunOrExec(
  mode: "run" | "exec",
  args: string[],
  globalHome: string | undefined,
  globalJson: boolean
): Promise<number> {
  const { values, positionals } = parseArgs({
    args,
    allowPositionals: true,
    options: {
      space: { type: "string" },
      thread: { type: "string" },
      continue: { type: "boolean" },
      model: { type: "string" },
      thinking: { type: "string" },
      "space-access": { type: "string" },
      approval: { type: "string" },
      ref: { type: "string", multiple: true },
      image: { type: "string", multiple: true },
      skill: { type: "string" },
      timeout: { type: "string" },
      stdin: { type: "boolean" },
      json: { type: "boolean" },
      "output-last-message": { type: "string" },
      help: { type: "boolean" },
    },
  })

  if (values.help) {
    process.stdout.write(
      `Usage: pite ${mode} [options] <prompt>\nOptions: --space <dir> --thread <id> --model <provider/id> --space-access <none|read|write|full> --approval <fail|auto-workspace|allow-all> --json --stdin --output-last-message <file> --timeout <sec>\n`
    )
    return EXIT_OK
  }

  const emitJson =
    mode === "exec" ? (values.json ?? true) : (values.json ?? globalJson)
  let promptText = positionals.join(" ").trim()
  if (values.stdin || promptText === "-") {
    promptText = (await readStdinText()).trim()
  }
  if (!promptText) {
    throw new CliUsageError(
      `pite ${mode} requires a prompt argument or --stdin`
    )
  }
  if (values.skill) {
    promptText = `/${values.skill.replace(/^\//, "")} ${promptText}`
  }

  const approvalMode = (values.approval ?? "fail") as PolicyApprovalMode
  if (!["fail", "auto-workspace", "allow-all"].includes(approvalMode)) {
    throw new CliUsageError(`Invalid --approval policy: ${approvalMode}`)
  }

  const spaceAccess = values["space-access"] as SpaceAccessMode | undefined
  if (spaceAccess && !["none", "read", "write", "full"].includes(spaceAccess)) {
    throw new CliUsageError(`Invalid --space-access: ${spaceAccess}`)
  }

  const timeoutSec = values.timeout ? Number(values.timeout) : undefined
  if (
    timeoutSec !== undefined &&
    (!Number.isFinite(timeoutSec) || timeoutSec <= 0)
  ) {
    throw new CliUsageError("--timeout must be a positive number of seconds")
  }

  const { engine, spaceId } = await createCliEngine({
    homeDir: globalHome,
    approval: approvalMode,
    spacePath: values.space,
  })

  try {
    let threadId = values.thread
    if (!threadId && values.continue) {
      const existing = await engine.listThreads({
        spaceId,
        archived: false,
      })
      threadId = existing[0]?.id
    }

    let thread
    if (threadId) {
      const opened = await engine.openThread(threadId)
      thread = opened.thread
    } else {
      thread = await engine.createThread({
        space: spaceId ? { spaceId } : undefined,
        permissions: {
          ...(spaceAccess ? { space: spaceAccess } : {}),
          approvalPolicy:
            approvalMode === "auto-workspace"
              ? "auto-workspace"
              : approvalMode === "allow-all"
                ? "never"
                : "on-request",
        },
        model: values.model,
        thinking: values.thinking as PiThinking | undefined,
      })
    }

    if (threadId && spaceAccess) {
      thread = await engine.setThreadPermissions(thread.id, {
        space: spaceAccess,
      })
    }

    const references = (values.ref ?? []).map(parseReference)
    const media: MediaRef[] = []
    for (const imgPath of values.image ?? []) {
      media.push(await engine.blobStore.registerPath(imgPath))
    }

    if (emitJson) {
      process.stdout.write(
        JSON.stringify({ type: "thread.started", thread }) + "\n"
      )
    }

    let lastAssistantText = ""
    let finalTurn: Turn | undefined
    let resolveTurn!: (turn: Turn) => void
    const turnDone = new Promise<Turn>((r) => {
      resolveTurn = r
    })

    const unsub = engine.subscribe((event) => {
      if (emitJson) {
        process.stdout.write(JSON.stringify(event) + "\n")
      } else if (event.type === "item/delta" && event.delta.kind === "text") {
        process.stdout.write(event.delta.delta)
      } else if (
        event.type === "item/started" &&
        event.item.type !== "userMessage" &&
        event.item.type !== "assistantMessage"
      ) {
        process.stderr.write(`[pite] ${event.item.type}: started\n`)
      }
      if (
        event.type === "item/completed" &&
        event.item.type === "assistantMessage"
      ) {
        lastAssistantText = event.item.text
      }
      if (event.type === "turn/completed" && event.threadId === thread.id) {
        finalTurn = event.turn
        resolveTurn(event.turn)
      }
    })

    let timedOut = false
    const timer = timeoutSec
      ? setTimeout(() => {
          timedOut = true
          void engine.interruptTurn(thread.id)
        }, timeoutSec * 1000)
      : undefined

    try {
      await engine.startTurn(thread.id, {
        text: promptText,
        model: values.model,
        thinking: values.thinking as PiThinking | undefined,
        references,
        media,
      })
      const completed = await turnDone
      if (!emitJson && lastAssistantText && !lastAssistantText.endsWith("\n")) {
        process.stdout.write("\n")
      }
      if (values["output-last-message"]) {
        await writeFile(
          values["output-last-message"],
          lastAssistantText,
          "utf8"
        )
      }
      if (timedOut) return EXIT_TIMEOUT
      if (completed.status === "failed") {
        if (
          completed.error?.includes("APPROVAL_DENIED") ||
          completed.error?.includes("PERMISSION_DENIED")
        ) {
          return EXIT_DENIED
        }
        if (!emitJson && completed.error) {
          process.stderr.write(`[pite] error: ${completed.error}\n`)
        }
        return EXIT_FAILED
      }
      return finalTurn?.status === "interrupted" ? EXIT_FAILED : EXIT_OK
    } finally {
      if (timer) clearTimeout(timer)
      unsub()
    }
  } catch (error) {
    const msg = error instanceof Error ? error.message : String(error)
    if (msg.includes("APPROVAL_DENIED") || msg.includes("PERMISSION_DENIED")) {
      if (emitJson) {
        process.stdout.write(
          JSON.stringify({ type: "error", code: "denied", message: msg }) + "\n"
        )
      } else {
        process.stderr.write(`[pite] denied: ${msg}\n`)
      }
      return EXIT_DENIED
    }
    throw error
  } finally {
    await engine.shutdown()
  }
}

async function handleThread(
  args: string[],
  globalHome: string | undefined,
  json: boolean
): Promise<number> {
  const [sub, ...rest] = args
  if (!sub || sub === "--help") {
    process.stdout.write(
      "Usage: pite thread <list | show <id> | search <query> | archive <id> | delete <id>>\n"
    )
    return EXIT_OK
  }
  const { engine } = await createCliEngine({ homeDir: globalHome })
  try {
    if (sub === "list") {
      const { values } = parseArgs({
        args: rest,
        allowPositionals: false,
        options: {
          space: { type: "string" },
          archived: { type: "boolean" },
          json: { type: "boolean" },
        },
      })
      const threads = await engine.listThreads({
        spaceId: values.space,
        archived: values.archived,
      })
      if (json || values.json) {
        process.stdout.write(JSON.stringify({ threads }) + "\n")
      } else {
        for (const t of threads) {
          process.stdout.write(`${t.id}\t${t.title}\n`)
        }
      }
      return EXIT_OK
    }
    if (sub === "show") {
      const id = rest[0]
      if (!id) throw new CliUsageError("pite thread show requires <id>")
      const res = await engine.openThread(id)
      process.stdout.write(JSON.stringify(res, null, 2) + "\n")
      return EXIT_OK
    }
    if (sub === "search") {
      const query = rest.join(" ").trim()
      const threads = await engine.listThreads({ query })
      process.stdout.write(JSON.stringify({ threads }) + "\n")
      return EXIT_OK
    }
    if (sub === "archive") {
      const id = rest[0]
      if (!id) throw new CliUsageError("pite thread archive requires <id>")
      const t = await engine.archiveThread(id, true)
      process.stdout.write(JSON.stringify({ thread: t }) + "\n")
      return EXIT_OK
    }
    if (sub === "delete") {
      const id = rest[0]
      if (!id) throw new CliUsageError("pite thread delete requires <id>")
      const deleted = await engine.deleteThread(id)
      process.stdout.write(JSON.stringify({ deleted }) + "\n")
      return deleted ? EXIT_OK : EXIT_FAILED
    }
    throw new CliUsageError(`Unknown thread subcommand: ${sub}`)
  } finally {
    await engine.shutdown()
  }
}

async function handleAuth(
  args: string[],
  globalHome: string | undefined
): Promise<number> {
  const [sub, ...rest] = args
  if (!sub || sub === "--help") {
    process.stdout.write(
      "Usage: pite auth <list | set-key <provider> --key-stdin | login <provider> | remove <provider> | verify <provider> | test <provider/model>>\n"
    )
    return EXIT_OK
  }
  const { engine } = await createCliEngine({ homeDir: globalHome })
  try {
    if (sub === "list") {
      const res = await engine.runAuthAction({ type: "list" })
      process.stdout.write(JSON.stringify(res, null, 2) + "\n")
      return res.error ? EXIT_FAILED : EXIT_OK
    }
    if (sub === "set-key") {
      const { values, positionals } = parseArgs({
        args: rest,
        allowPositionals: true,
        options: {
          "key-stdin": { type: "boolean" },
          "key-file": { type: "string" },
        },
      })
      const provider = positionals[0]
      if (!provider) throw new CliUsageError("auth set-key requires <provider>")
      let key = ""
      if (values["key-file"]) {
        key = (await readFile(values["key-file"], "utf8")).trim()
      } else if (values["key-stdin"]) {
        key = (await readStdinText()).trim()
      } else {
        throw new CliUsageError("Pass --key-stdin or --key-file <path>")
      }
      const res = await engine.runAuthAction({ type: "save", provider, key })
      process.stdout.write(JSON.stringify(res, null, 2) + "\n")
      return res.error ? EXIT_FAILED : EXIT_OK
    }
    if (sub === "login" || sub === "remove" || sub === "verify") {
      const provider = rest[0]
      if (!provider) throw new CliUsageError(`auth ${sub} requires <provider>`)
      const res = await engine.runAuthAction({ type: sub, provider })
      process.stdout.write(JSON.stringify(res, null, 2) + "\n")
      return res.error ? EXIT_FAILED : EXIT_OK
    }
    if (sub === "test") {
      const spec = rest[0]
      const slash = spec?.indexOf("/") ?? -1
      if (!spec || slash <= 0) {
        throw new CliUsageError("auth test requires <provider/model>")
      }
      const res = await engine.runAuthAction({
        type: "test",
        provider: spec.slice(0, slash),
        model: spec.slice(slash + 1),
      })
      process.stdout.write(JSON.stringify(res, null, 2) + "\n")
      return res.error ? EXIT_FAILED : EXIT_OK
    }
    throw new CliUsageError(`Unknown auth subcommand: ${sub}`)
  } finally {
    await engine.shutdown()
  }
}

async function handleSkills(
  args: string[],
  globalHome: string | undefined
): Promise<number> {
  const [sub, ...rest] = args
  if (!sub || sub === "--help") {
    process.stdout.write(
      "Usage: pite skills <list | enable <name> | disable <name>>\n"
    )
    return EXIT_OK
  }
  const { engine } = await createCliEngine({ homeDir: globalHome })
  try {
    if (sub === "list") {
      const skills = await engine.manageSkills()
      process.stdout.write(JSON.stringify({ skills }, null, 2) + "\n")
      return EXIT_OK
    }
    if (sub === "enable" || sub === "disable") {
      const name = rest[0]
      if (!name) throw new CliUsageError(`skills ${sub} requires <name>`)
      const skills = await engine.manageSkills({
        type: "toggle",
        name,
        enabled: sub === "enable",
      })
      process.stdout.write(JSON.stringify({ skills }, null, 2) + "\n")
      return EXIT_OK
    }
    throw new CliUsageError(`Unknown skills subcommand: ${sub}`)
  } finally {
    await engine.shutdown()
  }
}

async function handleExtensions(
  args: string[],
  globalHome: string | undefined
): Promise<number> {
  const [sub, ...rest] = args
  if (!sub || sub === "--help") {
    process.stdout.write(
      "Usage: pite extensions <list | install <spec> | enable <name> | disable <name> | remove <name>>\n"
    )
    return EXIT_OK
  }
  const { engine } = await createCliEngine({ homeDir: globalHome })
  try {
    if (sub === "list") {
      const res = await engine.manageExtensions()
      process.stdout.write(JSON.stringify(res, null, 2) + "\n")
      return EXIT_OK
    }
    if (sub === "install") {
      const spec = rest[0]
      if (!spec) throw new CliUsageError("extensions install requires <spec>")
      const res = await engine.manageExtensions({ type: "install", spec })
      process.stdout.write(JSON.stringify(res, null, 2) + "\n")
      return EXIT_OK
    }
    if (sub === "enable" || sub === "disable") {
      const name = rest[0]
      if (!name) throw new CliUsageError(`extensions ${sub} requires <name>`)
      const res = await engine.manageExtensions({
        type: "toggle",
        name,
        enabled: sub === "enable",
      })
      process.stdout.write(JSON.stringify(res, null, 2) + "\n")
      return EXIT_OK
    }
    if (sub === "remove") {
      const name = rest[0]
      if (!name) throw new CliUsageError("extensions remove requires <name>")
      const res = await engine.manageExtensions({ type: "uninstall", name })
      process.stdout.write(JSON.stringify(res, null, 2) + "\n")
      return EXIT_OK
    }
    throw new CliUsageError(`Unknown extensions subcommand: ${sub}`)
  } finally {
    await engine.shutdown()
  }
}

export async function runCli(argv: string[]): Promise<number> {
  // Parse leading global options before the subcommand
  let homeDir: string | undefined
  let json = false
  let i = 0
  while (i < argv.length) {
    const token = argv[i]!
    if (token === "--help" || token === "-h") {
      process.stdout.write(HELP_TEXT)
      return EXIT_OK
    }
    if (token === "--json") {
      json = true
      i++
      continue
    }
    if (token === "--home") {
      homeDir = argv[i + 1]
      if (!homeDir) throw new CliUsageError("--home requires a directory")
      i += 2
      continue
    }
    if (token.startsWith("--home=")) {
      homeDir = token.slice("--home=".length)
      i++
      continue
    }
    break
  }

  const command = argv[i]
  const rest = argv.slice(i + 1)
  if (!command) {
    process.stdout.write(HELP_TEXT)
    return EXIT_OK
  }

  switch (command) {
    case "app-server":
      return handleAppServer(rest, homeDir)
    case "run":
      return handleRunOrExec("run", rest, homeDir, json)
    case "exec":
      return handleRunOrExec("exec", rest, homeDir, json)
    case "thread":
      return handleThread(rest, homeDir, json)
    case "auth":
      return handleAuth(rest, homeDir)
    case "skills":
      return handleSkills(rest, homeDir)
    case "extensions":
      return handleExtensions(rest, homeDir)
    default:
      throw new CliUsageError(`Unknown command: ${command}`)
  }
}

const isMain =
  process.argv[1] &&
  (process.argv[1].endsWith("/cli.mjs") ||
    process.argv[1].endsWith("/cli/main.ts") ||
    process.argv[1].endsWith("/cli/main.mjs"))

if (isMain) {
  runCli(process.argv.slice(2))
    .then((code) => {
      process.exitCode = code
    })
    .catch((error) => {
      if (error instanceof CliUsageError) {
        process.stderr.write(`[pite] ${error.message}\n`)
        process.exitCode = EXIT_USAGE
      } else {
        process.stderr.write(
          `[pite] ${error instanceof Error ? error.message : String(error)}\n`
        )
        process.exitCode = EXIT_FAILED
      }
    })
}
