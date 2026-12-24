import {
  encodeEidosFileMultiSelectValues,
  isCanonicalEidosFileDate,
  isCanonicalEidosFileInstant,
  isEidosFileFieldWritable,
  isEidosFileUriReference,
  parseEidosFileSelectOptions,
  type EidosFileFieldInfo,
  type EidosFileRowValue,
} from "@eidos.space/eidos-file"
import type { FileMetaPatch, FileMetaValue } from "@eidos.space/plugin-sdk"
import type { XmetaField, XmetaSchema } from "@eidos.space/pite/client"

/** Field types the agent file-metadata patcher can write through the canonical Runtime. */
const AGENT_WRITABLE_TYPES = new Set([
  "text",
  "number",
  "integer",
  "checkbox",
  "date",
  "datetime",
  "url",
  "rating",
  "select",
  "multi-select",
])

export interface AgentFileMetaField {
  field: EidosFileFieldInfo
  key: string
  writable: boolean
  options: string[]
  max?: number
}

export interface AgentFileMetaPatchPlan {
  /** Field id -> canonical Runtime row value, ready for `updateRow`. */
  updates: Array<{ fieldId: string; value: EidosFileRowValue }>
  /** Field ids to clear (set to null through the canonical Runtime). */
  removes: string[]
}

function storageKey(field: EidosFileFieldInfo): string {
  return String(
    field.settings?.vtabStorageKey ??
      field.physicalName ??
      field.tableColumnName
  )
}

function selectOptions(field: EidosFileFieldInfo): string[] {
  const fromProperty = parseEidosFileSelectOptions(field.property).map(
    (option) => option.name
  )
  if (fromProperty.length) return fromProperty
  return parseEidosFileSelectOptions(field.settings).map(
    (option) => option.name
  )
}

function ratingMax(field: EidosFileFieldInfo): number {
  const settings = field.settings
  if (typeof settings?.max === "number" && settings.max > 0) return settings.max
  const display = settings?.display
  if (
    typeof display === "object" &&
    display !== null &&
    typeof (display as { max?: unknown }).max === "number" &&
    (display as { max: number }).max > 0
  ) {
    return (display as { max: number }).max
  }
  return 5
}

function describeField(field: EidosFileFieldInfo): AgentFileMetaField {
  const options =
    field.type === "select" || field.type === "multi-select"
      ? selectOptions(field)
      : []
  return {
    field,
    key: storageKey(field),
    writable:
      field.writable !== false &&
      isEidosFileFieldWritable(field) &&
      AGENT_WRITABLE_TYPES.has(field.type),
    options,
    ...(field.type === "rating" ? { max: ratingMax(field) } : {}),
  }
}

/**
 * The agent-visible fields of the Space fs_meta table: hidden, system and
 * derived fields are filtered out, mirroring `getExplorerFilterFields`.
 */
export function agentFileMetaFields(
  fields: readonly EidosFileFieldInfo[]
): AgentFileMetaField[] {
  return fields
    .filter(
      (field) =>
        field.settings?.isSystem !== true &&
        field.valueKind !== "system" &&
        field.valueKind !== "derived" &&
        !field.isDerived &&
        !field.isHidden
    )
    .map(describeField)
}

/** Builds the shared `XmetaSchema` contract from an opened fs_meta table. */
export function agentFileMetaSchema(
  fields: readonly EidosFileFieldInfo[]
): XmetaSchema {
  return {
    configured: true,
    fields: agentFileMetaFields(fields).map((described): XmetaField => {
      const { field } = described
      return {
        name: field.name,
        key: described.key,
        type: field.type,
        writable: described.writable,
        ...(field.type === "select" || field.type === "multi-select"
          ? { options: described.options }
          : {}),
        ...(described.max !== undefined ? { max: described.max } : {}),
        ...(field.nullable === true ? { nullable: true } : {}),
      }
    }),
  }
}

function invalid(message: string): Error {
  return new Error(`INVALID_REQUEST: ${message}`)
}

function encodeValue(
  described: AgentFileMetaField,
  value: FileMetaValue
): EidosFileRowValue {
  const { field, key } = described
  if (value === null) {
    if (field.nullable !== true)
      throw invalid(`Field "${key}" is not nullable; remove it instead`)
    return null
  }
  switch (field.type) {
    case "text":
      if (typeof value !== "string")
        throw invalid(`Field "${key}" expects a string value`)
      return value
    case "url":
      if (typeof value !== "string" || !isEidosFileUriReference(value))
        throw invalid(`Field "${key}" expects a URL string value`)
      return value
    case "date":
      if (typeof value !== "string" || !isCanonicalEidosFileDate(value))
        throw invalid(`Field "${key}" expects a canonical date (YYYY-MM-DD)`)
      return value
    case "datetime":
      if (typeof value !== "string" || !isCanonicalEidosFileInstant(value))
        throw invalid(`Field "${key}" expects a canonical datetime value`)
      return value
    case "integer":
      if (
        typeof value !== "number" ||
        !Number.isInteger(value) ||
        !Number.isSafeInteger(value)
      )
        throw invalid(`Field "${key}" expects an integer value`)
      return value
    case "number":
      if (typeof value !== "number" || !Number.isFinite(value))
        throw invalid(`Field "${key}" expects a numeric value`)
      return value
    case "rating": {
      const max = described.max ?? 5
      if (
        typeof value !== "number" ||
        !Number.isInteger(value) ||
        value < 0 ||
        value > max
      )
        throw invalid(
          `Field "${key}" expects an integer rating between 0 and ${max}`
        )
      return value
    }
    case "checkbox":
      if (typeof value !== "boolean")
        throw invalid(`Field "${key}" expects a boolean value`)
      return value ? 1 : 0
    case "select":
      if (typeof value !== "string" || !described.options.includes(value))
        throw invalid(
          `Field "${key}" expects one of: ${described.options.join(", ") || "(no options configured)"}`
        )
      return value
    case "multi-select": {
      if (
        !Array.isArray(value) ||
        value.some((entry) => typeof entry !== "string")
      )
        throw invalid(`Field "${key}" expects an array of option strings`)
      const selected = value as string[]
      const unknown = selected.find(
        (entry) => !described.options.includes(entry)
      )
      if (unknown !== undefined)
        throw invalid(
          `Field "${key}" got unknown option "${unknown}"; expected one of: ${described.options.join(", ") || "(no options configured)"}`
        )
      return encodeEidosFileMultiSelectValues(selected) ?? ""
    }
    default:
      throw invalid(`Field "${key}" of type "${field.type}" is not writable`)
  }
}

/**
 * Validates an agent patch against the configured schema and converts it to
 * canonical Runtime row updates. Only storage keys are accepted; unknown,
 * unwritable or system fields and ill-typed values are rejected before any
 * write happens, so an invalid patch has no side effects.
 */
export function planAgentFileMetaPatch(
  fields: readonly EidosFileFieldInfo[],
  patch: FileMetaPatch
): AgentFileMetaPatchPlan {
  const described = agentFileMetaFields(fields)
  const byKey = new Map(described.map((entry) => [entry.key, entry]))
  const set = patch.set ?? {}
  const remove = patch.remove ?? []
  if (!Object.keys(set).length && !remove.length)
    throw invalid("Provide at least one set or remove entry")
  const updates: AgentFileMetaPatchPlan["updates"] = []
  const removes: string[] = []
  const requireWritable = (key: string): AgentFileMetaField => {
    const entry = byKey.get(key)
    if (!entry) throw invalid(`Unknown file metadata field "${key}"`)
    if (!entry.writable) throw invalid(`Field "${key}" is not writable`)
    return entry
  }
  for (const [key, value] of Object.entries(set)) {
    const entry = requireWritable(key)
    updates.push({
      fieldId: entry.field.id,
      value: encodeValue(entry, value),
    })
  }
  for (const key of remove) {
    const entry = requireWritable(key)
    if (entry.field.nullable !== true)
      throw invalid(
        `Field "${key}" cannot be cleared because it is not nullable; set an empty value instead`
      )
    removes.push(entry.field.id)
  }
  return { updates, removes }
}
