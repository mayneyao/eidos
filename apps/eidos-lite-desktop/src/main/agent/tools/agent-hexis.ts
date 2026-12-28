import { PluginError } from "@eidos.space/plugin-runtime/rpc"
import type { FileMetaPatch, FileMetaValues } from "@eidos.space/plugin-sdk"
import { SPARK_ACTIVATION_REQUIRED } from "../../../shared/spark"
import { fileMetaPatch } from "../../plugins/filemeta"
import { resolvePluginFile } from "../../space/plugin-file-mutations"
import { normalizeMutableRelativePath } from "../../space/space-paths"
import type {
  PiHexisMutateRequest,
  PiHexisQueryRequest,
  PiHexisResult,
} from "../../../shared/agent/pi"
import type { HexisSchema } from "@eidos.space/pite/client"

export type { HexisSchema }

/** The only file-metadata namespace exposed to native agent tools. */
export const HEXIS_NAMESPACE = "space.eidos.meta"

export interface HexisSession {
  canonical: { root: string }
  readOnly: boolean
  readFileMeta(path: string, namespace: string): Promise<FileMetaValues>
  patchFileMeta(
    path: string,
    namespace: string,
    patch: FileMetaPatch
  ): Promise<FileMetaValues>
  getAgentFileMetaSchema(): Promise<HexisSchema>
  patchAgentFileMeta(
    path: string,
    patch: FileMetaPatch,
    isCurrent: HexisCurrentCheck
  ): Promise<FileMetaValues>
}

/**
 * Normalizes a file-metadata path and requires it to be one existing
 * ordinary file in the session Space. Rejects escaping paths, the Space
 * root, `.eidos`/`.graft` implementation paths, `.eidos` files (any case),
 * hidden path segments, backslashes, directories and symlinks.
 */
export async function requireExistingMetaFile(
  session: HexisSession,
  relPath: string
): Promise<string> {
  if (typeof relPath !== "string" || !relPath || relPath.includes("\\")) {
    throw new PluginError(
      "INVALID_REQUEST",
      "Path must be a visible Space-relative file path"
    )
  }
  let normalized: string
  try {
    normalized = normalizeMutableRelativePath(relPath)
  } catch {
    throw new PluginError(
      "INVALID_REQUEST",
      "Path must be a visible Space-relative file path"
    )
  }
  if (normalized.split("/").some((segment) => segment.startsWith("."))) {
    throw new PluginError(
      "INVALID_REQUEST",
      "Hidden paths are not supported for file metadata"
    )
  }
  if (normalized.toLowerCase().endsWith(".eidos")) {
    throw new PluginError(
      "INVALID_REQUEST",
      "Use eidos_query/eidos_mutate for .eidos files"
    )
  }
  const { stats } = await resolvePluginFile(session.canonical.root, normalized)
  if (!stats) throw new Error(`File does not exist: ${normalized}`)
  return normalized
}

function hexisError(error: unknown): string {
  if (error instanceof PluginError) {
    if (error.code === "INVALID_REQUEST")
      return `INVALID_REQUEST: ${error.message}`
    if (error.code === "PERMISSION_DENIED")
      return `PERMISSION_DENIED: ${error.message}`
    return error.message
  }
  const message = error instanceof Error ? error.message : String(error)
  if (message.includes(SPARK_ACTIVATION_REQUIRED))
    return SPARK_ACTIVATION_REQUIRED
  if (/Space is read-only|read-only/i.test(message))
    return "PERMISSION_DENIED: Space is read-only"
  if (/does not exist|not found|Target file/i.test(message))
    return `NOT_FOUND: ${message}`
  return message
}

export type HexisCurrentCheck = () => boolean

function assertCurrent(isCurrent: HexisCurrentCheck): void {
  if (!isCurrent())
    throw new PluginError("PERMISSION_DENIED", "Access disabled")
}

export type PiHexisQueryResult = HexisSchema & Partial<PiHexisResult>

export async function queryAgentFileMeta(
  session: HexisSession,
  data: PiHexisQueryRequest,
  isCurrent: HexisCurrentCheck = () => true,
  writable = false
): Promise<PiHexisQueryResult> {
  const schema = await session.getAgentFileMetaSchema()
  assertCurrent(isCurrent)
  const effectiveWritable = writable && !session.readOnly
  // Only a concrete file query counts as a read for write authorization;
  // a schema-only list must never grant it.
  if (data.path === undefined) return withWritable(schema, effectiveWritable)
  const path = await requireExistingMetaFile(session, data.path)
  assertCurrent(isCurrent)
  const values = (await session.readFileMeta(
    path,
    HEXIS_NAMESPACE
  )) as FileMetaValues
  return {
    ...withWritable(schema, effectiveWritable && !session.readOnly),
    path,
    values,
  }
}

function withWritable(schema: HexisSchema, writable: boolean): HexisSchema {
  if (writable) return schema
  return {
    ...schema,
    fields: schema.fields.map((field) => ({ ...field, writable: false })),
  }
}

/** Validates a file-metadata patch and rejects empty patches. */
export function validateFileMetaPatch(patch: unknown): FileMetaPatch {
  const validated = fileMetaPatch(patch)
  if (!Object.keys(validated.set ?? {}).length && !validated.remove?.length)
    throw new PluginError(
      "INVALID_REQUEST",
      "Provide at least one set or remove entry"
    )
  return validated
}

export async function mutateAgentFileMeta(
  session: HexisSession,
  data: PiHexisMutateRequest,
  queriedPaths: ReadonlySet<string>,
  isCurrent: HexisCurrentCheck = () => true
): Promise<PiHexisResult> {
  if (session.readOnly)
    throw new PluginError("PERMISSION_DENIED", "Space is read-only")
  const patch = validateFileMetaPatch({ set: data.set, remove: data.remove })
  const path = await requireExistingMetaFile(session, data.path)
  assertCurrent(isCurrent)
  if (session.readOnly)
    throw new PluginError("PERMISSION_DENIED", "Space is read-only")
  if (!queriedPaths.has(path))
    throw new PluginError(
      "INVALID_REQUEST",
      "READ_REQUIRED: Read this file's metadata with hexis_query before hexis_mutate in the same turn."
    )
  const values = (await session.patchAgentFileMeta(
    path,
    patch,
    isCurrent
  )) as FileMetaValues
  return { path, values }
}

export function agentHexisErrorMessage(error: unknown): string {
  return hexisError(error)
}
