import { defineTool } from "@earendil-works/pi-coding-agent"
import { Type } from "typebox"
import type { FileMetaValues } from "@eidos.space/plugin-sdk"
import type {
  PiXmetaQueryResult,
  PiXmetaRequest as XmetaRequest,
} from "../../shared/agent/pi"

export type { XmetaRequest }

interface XmetaHost {
  request: (
    payload: Omit<XmetaRequest, "id">,
    signal?: AbortSignal
  ) => Promise<string>
  writable: () => boolean
  inspectionOnly: boolean
  readPaths: () => Set<string>
}

function filePath(path: string): string {
  const value = path.replace(/^\.\//, "").replace(/\/$/, "")
  if (
    !value ||
    value === "." ||
    /^[~@]|[:\\\0]/.test(value) ||
    value.split("/").some((part) => !part || part.startsWith("."))
  )
    throw Error("XMETA_INVALID_PATH: Use a visible Space-relative file path")
  if (/\.eidos$/i.test(value))
    throw Error(
      "XMETA_INVALID_PATH: Use eidos_query/eidos_mutate for .eidos files"
    )
  return value
}

function assertMetaValue(value: unknown, depth = 0): void {
  if (depth > 32)
    throw Error("INVALID_PATCH: File metadata value nesting too deep")
  if (value === null || typeof value === "string" || typeof value === "boolean")
    return
  if (typeof value === "number") {
    if (!Number.isFinite(value))
      throw Error("INVALID_PATCH: File metadata numbers must be finite")
    return
  }
  if (Array.isArray(value)) {
    for (const item of value) assertMetaValue(item, depth + 1)
    return
  }
  if (typeof value === "object") {
    const proto = Object.getPrototypeOf(value)
    if (proto !== Object.prototype && proto !== null)
      throw Error("INVALID_PATCH: File metadata values must be plain JSON")
    for (const item of Object.values(value as Record<string, unknown>))
      assertMetaValue(item, depth + 1)
    return
  }
  throw Error("INVALID_PATCH: File metadata values must be JSON values")
}

function assertMetaKey(key: string): void {
  if (
    !key ||
    key.includes("\0") ||
    Buffer.byteLength(key, "utf8") > 1024 ||
    key.trim() !== key
  )
    throw Error("INVALID_PATCH: Invalid file metadata key")
}

function buildPatch(
  set: Record<string, unknown> | undefined,
  remove: string[] | undefined
): { set?: Record<string, unknown>; remove?: string[] } {
  const patch: { set?: Record<string, unknown>; remove?: string[] } = {}
  const setRecord: Record<string, unknown> = {}
  if (set !== undefined) {
    if (typeof set !== "object" || set === null || Array.isArray(set))
      throw Error("INVALID_PATCH: set must be an object")
    for (const [key, value] of Object.entries(set)) {
      assertMetaKey(key)
      assertMetaValue(value)
      setRecord[key] = value
    }
    if (Object.keys(setRecord).length) patch.set = setRecord
  }
  if (remove !== undefined) {
    if (!Array.isArray(remove))
      throw Error("INVALID_PATCH: remove must be an array of keys")
    const seen = new Set<string>()
    for (const key of remove) {
      if (typeof key !== "string")
        throw Error("INVALID_PATCH: remove keys must be strings")
      assertMetaKey(key)
      if (seen.has(key))
        throw Error("INVALID_PATCH: remove keys must be unique")
      seen.add(key)
      if (Object.hasOwn(setRecord, key))
        throw Error("INVALID_PATCH: A key cannot be both set and removed")
    }
    if (remove.length) patch.remove = [...remove]
  }
  const keyCount = Object.keys(setRecord).length + (patch.remove?.length ?? 0)
  if (keyCount === 0)
    throw Error("INVALID_PATCH: Provide at least one set or remove entry")
  if (keyCount > 1024) throw Error("INVALID_PATCH: Too many file metadata keys")
  if (Buffer.byteLength(JSON.stringify(patch), "utf8") > 1024 * 1024)
    throw Error("INVALID_PATCH: File metadata patch too large")
  return patch
}

function parseResult(result: string, path: string) {
  if (!result.startsWith("{")) throw Error(result)
  const parsed = JSON.parse(result) as { path?: unknown; values?: unknown }
  const values =
    parsed.values &&
    typeof parsed.values === "object" &&
    !Array.isArray(parsed.values)
      ? parsed.values
      : {}
  return {
    path: typeof parsed.path === "string" ? parsed.path : path,
    values,
  }
}

function parseQueryResult(result: string, path?: string) {
  if (!result.startsWith("{")) throw Error(result)
  const parsed = JSON.parse(result) as Partial<PiXmetaQueryResult>
  const body: PiXmetaQueryResult = {
    configured: parsed.configured === true,
    fields: Array.isArray(parsed.fields) ? parsed.fields : [],
  }
  if (path !== undefined) {
    body.path = path
    body.values =
      parsed.values &&
      typeof parsed.values === "object" &&
      !Array.isArray(parsed.values)
        ? (parsed.values as FileMetaValues)
        : {}
  }
  return body
}

const pathParameter = Type.String({ minLength: 1, maxLength: 2048 })

export function xmetaTools(host: XmetaHost) {
  const query = defineTool({
    name: "xmeta_query",
    label: "Read file metadata",
    executionMode: "sequential",
    description:
      "Read native file metadata (fixed space.eidos.meta namespace) for a single existing ordinary Space file. Omit path to return only the folder schema {configured, fields} (field key is the storage key; only writable:true fields may be written); a schema query does not authorize mutation. With a visible Space-relative path, returns {configured, fields, path, values}; missing metadata returns {}. Read a file before patching it with xmeta_mutate in the same turn.",
    parameters: Type.Object({ path: Type.Optional(pathParameter) }),
    execute: async (_id, args, signal) => {
      const path = args.path === undefined ? undefined : filePath(args.path)
      const result = await host.request(
        {
          type: "xmeta-query",
          ...(path === undefined ? {} : { path }),
          ...(host.inspectionOnly ? { inspectionOnly: true } : {}),
        },
        signal
      )
      const body = parseQueryResult(result, path)
      // Only a concrete file query authorizes mutation this turn.
      if (path !== undefined) host.readPaths().add(path)
      return {
        content: [{ type: "text" as const, text: JSON.stringify(body) }],
        details: body,
      }
    },
  })
  if (host.inspectionOnly) return [query]
  const mutate = defineTool({
    name: "xmeta_mutate",
    label: "Patch file metadata",
    executionMode: "sequential",
    description:
      "Patch native file metadata (fixed space.eidos.meta namespace) on a single existing ordinary Space file. You must call xmeta_query for the same path earlier in this turn before mutating (a schema-only query without path does not count). Use only storage keys of configured, writable:true fields. Provide set and/or remove; a key cannot be both. Returns the latest metadata after the patch.",
    parameters: Type.Object({
      path: pathParameter,
      set: Type.Optional(
        Type.Record(Type.String({ minLength: 1 }), Type.Unknown())
      ),
      remove: Type.Optional(
        Type.Array(Type.String({ minLength: 1 }), { maxItems: 1024 })
      ),
    }),
    execute: async (_id, args, signal) => {
      if (!host.writable())
        throw Error("PERMISSION_DENIED: Space write access required")
      const path = filePath(args.path)
      if (!host.readPaths().has(path))
        throw Error(
          "READ_REQUIRED: Read this file's metadata with xmeta_query before xmeta_mutate in the same turn."
        )
      const patch = buildPatch(args.set, args.remove)
      const result = await host.request(
        { type: "xmeta-mutate", path, ...patch },
        signal
      )
      const { values } = parseResult(result, path)
      host.readPaths().add(path)
      return {
        content: [
          { type: "text" as const, text: JSON.stringify({ path, values }) },
        ],
        details: { path, patch, values },
      }
    },
  })
  return [query, mutate]
}
