import {
  defineTool,
  createReadToolDefinition,
  createLsToolDefinition,
  createFindToolDefinition,
  createGrepToolDefinition,
  createWriteToolDefinition,
  createEditToolDefinition,
  createBashToolDefinition,
} from "@earendil-works/pi-coding-agent"
import { join, parse, matchesGlob, posix } from "node:path"
import type {
  PiImage,
  PiSpaceRequest,
  PiWriteRequest,
  SpaceInventory,
} from "../../shared/agent/pi"

export const inspection = [
  "read",
  "ls",
  "find",
  "grep",
  "eidos_query",
  "hexis_query",
]
// Transcription is read-only for the parent session, but inspection-only
// subagents and delegated sessions must not advertise it: their runs cannot
// execute it (model downloads are a write side effect).
export const ASR_TOOLS = ["space_transcribe"]
export const workspace = [
  "edit",
  "write",
  "organize",
  "eidos_mutate",
  "hexis_mutate",
]

function scoped(path = ".") {
  const value = path.replace(/^\.\//, "").replace(/\/$/, "")
  if (path === "." || path === "./") return "."
  if (
    /^[~@]|[:\\\0]/.test(value) ||
    value.split("/").some((part) => !part || part.startsWith("."))
  )
    throw Error("Use a visible Space-relative path")
  return value
}

// Owned by one turn. Only paginated reads reuse the last text snapshot.
// Explicit reloads and edits always go through the host.
export interface ReadWindow {
  last?: { path: string; text: string }
}
export function spaceTools(
  cwd: string,
  host: {
    request: (
      payload: Omit<PiSpaceRequest, "id"> | Omit<PiWriteRequest, "id">,
      signal?: AbortSignal
    ) => Promise<string>
    read: (
      path: string,
      signal?: AbortSignal,
      forEdit?: boolean
    ) => Promise<PiImage | string>
    readSkillReference?: (
      path: string,
      signal?: AbortSignal
    ) => Promise<string | undefined>
    window?: () => ReadWindow | undefined
    onSaved?: (path: string) => void
    writable: () => boolean
    full: () => boolean
  }
) {
  // Pi handles schemas, line ranges, output limits and edit matching. The host
  // resolves every path. Never let Pi fall back to its local filesystem here.
  const root = join(parse(cwd).root, "__eidos_space__")
  const read = createReadToolDefinition(root),
    ls = createLsToolDefinition(root),
    find = createFindToolDefinition(root),
    grep = createGrepToolDefinition(root),
    write = createWriteToolDefinition(root),
    edit = createEditToolDefinition(root)
  const bash = createBashToolDefinition(cwd, {
    exposeSessionEnvironment: false,
    spawnHook: (ctx) => ({ ...ctx, cwd }),
  })
  async function inventory(signal?: AbortSignal): Promise<SpaceInventory> {
    const result = await host.request(
      { type: "space-read", inventory: true },
      signal
    )
    if (!result.startsWith("{")) throw Error(result)
    return JSON.parse(result)
  }
  async function save(
    path: string,
    content: string,
    signal?: AbortSignal,
    before?: string
  ) {
    if (!host.writable()) throw Error("PERMISSION_DENIED: Read-only Space")
    const result = await host.request(
      {
        type: "space-write",
        operation: before === undefined ? "create" : "save",
        path,
        content,
        before,
      },
      signal
    )
    const receipt =
      result === "Saved"
        ? { saved: true }
        : result.startsWith("{")
          ? JSON.parse(result)
          : null
    if (receipt?.saved !== true) throw Error(result)
    host.onSaved?.(path)
    return typeof receipt.changeId === "string" ? receipt.changeId : undefined
  }
  return [
    defineTool({
      ...read,
      description:
        "Read a Space text file, supported image, or an active skill's bundled reference. Use grep and targeted 1-based offset/limit ranges for large files. Reuse ranges already read. Offset 1 refreshes the snapshot. Use eidos_query for tables.",
      async execute(...args: Parameters<typeof read.execute>) {
        const [id, input, signal, update, ctx] = args
        const path = scoped(input.path)
        const page = host.window?.()
        const cached =
          (input.offset ?? 1) > 1 &&
          page?.last?.path === path &&
          !signal?.aborted
            ? page.last.text
            : undefined
        const data =
          cached ??
          (await host.readSkillReference?.(path, signal)) ??
          (await host.read(path, signal))
        if (
          page &&
          typeof data === "string" &&
          !path.toLowerCase().endsWith(".eidos")
        )
          page.last = { path, text: data }
        if (typeof data !== "string")
          return { content: [data], details: undefined }
        return createReadToolDefinition(root, {
          operations: {
            access: async () => {},
            readFile: async () => Buffer.from(data),
          },
        }).execute(id, { ...input, path }, signal, update, {
          ...ctx,
          cwd: root,
        })
      },
    }),
    defineTool({
      ...ls,
      description:
        "List visible files and directories at a Space-relative path. Omit path or use '.' for the Space root.",
      async execute(...args: Parameters<typeof ls.execute>) {
        const [id, input, signal, update, ctx] = args
        const path = scoped(input.path === "" ? "." : input.path)
        const { files, directories } = await inventory(signal)
        const dirs = new Set([root, ...directories.map((p) => join(root, p))])
        return createLsToolDefinition(root, {
          operations: {
            exists: (p) => dirs.has(p),
            stat: (p) => ({ isDirectory: () => dirs.has(p) }),
            readdir: () =>
              [...directories, ...files]
                .filter((p) => posix.dirname(p) === path)
                .map((p) => posix.basename(p)),
          },
        }).execute(id, { ...input, path }, signal, update, {
          ...ctx,
          cwd: root,
        })
      },
    }),
    defineTool({
      ...find,
      description:
        "Find visible files by case-insensitive glob under path (default Space root). Bare names match at any depth. Total matches is exact before output limits. For counts use limit=1 and report the total.",
      async execute(...args: Parameters<typeof find.execute>) {
        const [id, input, signal, update, ctx] = args
        const path = scoped(input.path)
        const { files, directories } = await inventory(signal)
        const prefix = path === "." ? "" : path + "/"
        let total = 0
        const result = await createFindToolDefinition(root, {
          operations: {
            exists: () => path === "." || directories.includes(path),
            glob: (pattern, _base, { limit }) => {
              const paths: string[] = []
              const glob = pattern.toLowerCase()
              for (const file of files) {
                if (!file.startsWith(prefix)) continue
                const candidate = glob.includes("/")
                  ? file.slice(prefix.length)
                  : posix.basename(file)
                if (!matchesGlob(candidate.toLowerCase(), glob)) continue
                total++
                if (paths.length < limit) paths.push(join(root, file))
              }
              return paths
            },
          },
        }).execute(id, { ...input, path }, signal, update, {
          ...ctx,
          cwd: root,
        })
        return {
          ...result,
          content: [
            { type: "text" as const, text: "Total matches: " + total },
            ...result.content,
          ],
          details: { ...result.details, total },
        }
      },
    }),
    defineTool({
      ...grep,
      description:
        "Search visible text files by regex or literal, optionally restricted by path and glob. Returns matching snippets, up to 100 hits.",
      async execute(...args: Parameters<typeof grep.execute>) {
        const [, input, signal] = args
        const result = await host.request(
          { type: "space-read", grep: { ...input, path: scoped(input.path) } },
          signal
        )
        if (!result.startsWith("{")) throw Error(result)
        return {
          content: [{ type: "text" as const, text: result }],
          details: undefined,
        }
      },
    }),
    defineTool({
      name: write.name,
      label: write.label,
      parameters: write.parameters,
      description:
        "Create a requested text file (up to 128000 characters) in an existing Space directory. Never overwrites. Use edit for existing files. Do not create automatic backups or write probes.",
      async execute(...args: Parameters<typeof write.execute>) {
        const [id, input, signal, update, ctx] = args
        const path = scoped(input.path)
        let changeId: string | undefined
        const result = await createWriteToolDefinition(root, {
          operations: {
            mkdir: async () => {},
            writeFile: async (_, content) => {
              changeId = await save(path, content, signal)
            },
          },
        }).execute(id, { ...input, path }, signal, update, {
          ...ctx,
          cwd: root,
        })
        return { ...result, details: { changeId } }
      },
    }),
    defineTool({
      ...edit,
      description:
        "Edit existing Space text files in place, including Markdown, HTML, CSS, JS, TS and JSON. Supply unique exact matches. Group related edits in one call. This tool reads the current file and checks its revision before saving.",
      async execute(...args: Parameters<typeof edit.execute>) {
        const [id, input, signal, update, ctx] = args
        const path = scoped(input.path)
        const before = await host.read(path, signal, true)
        if (typeof before !== "string") throw Error("Expected text")
        let changeId: string | undefined
        const result = await createEditToolDefinition(root, {
          operations: {
            access: async () => {},
            readFile: async () => Buffer.from(before),
            writeFile: async (_, content) => {
              changeId = await save(path, content, signal, before)
            },
          },
        }).execute(id, { ...input, path }, signal, update, {
          ...ctx,
          cwd: root,
        })
        return {
          ...result,
          details: result.details ? { ...result.details, changeId } : undefined,
        }
      },
    }),
    defineTool({
      ...bash,
      description:
        "Run a shell command from the Space root with full system access. Never inspect app internals or access .eidos databases via shell.",
      execute(...args: Parameters<typeof bash.execute>) {
        if (!host.full()) throw Error("PERMISSION_DENIED: Full access required")
        const command = args[1].command
        if (
          /app\.asar\b|\basar\s+(?:extract|list)\b|Eidos Lite\.app\/Contents/i.test(
            command
          ) ||
          (/\.eidos\b/i.test(command) &&
            /sqlite|duckdb|better-sqlite|sql\.js/i.test(command))
        )
          throw Error(
            "PERMISSION_DENIED: Use dedicated Eidos tools. Do not retry or bypass tool limits."
          )
        return bash.execute(...args)
      },
    }),
  ]
}
