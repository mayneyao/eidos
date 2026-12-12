import type { EidosFileFieldInfo } from "@eidos.space/eidos-file"

// A field's visible name has its own per-table UNIQUE constraint. SQLite
// NOCASE folds ASCII only, including for fields hidden in the current view.
function fieldNameKey(name: string) {
  return name.replace(/[A-Z]/g, (letter) => letter.toLowerCase())
}

export function fieldNameTaken(
  name: string,
  fields: readonly EidosFileFieldInfo[]
) {
  const key = fieldNameKey(name.trim())
  return key !== "" && fields.some((field) => fieldNameKey(field.name) === key)
}

export function nextFieldName(
  base: string,
  fields: readonly EidosFileFieldInfo[]
) {
  const used = new Set(fields.map((field) => fieldNameKey(field.name)))
  const key = fieldNameKey(base)
  if (!used.has(key)) return base
  let suffix = 2
  while (used.has(`${key} ${suffix}`)) suffix++
  return `${base} ${suffix}`
}

// A concurrent schema change can still race the picker snapshot. Both the
// runtime validation error and the SQLite error can be wrapped by the host.
export function isFieldNameConflict(error: unknown) {
  const message = error instanceof Error ? error.message : String(error)
  return (
    message.includes("Field names are not unique") ||
    message.includes(
      "UNIQUE constraint failed: eidos__fields.table_id, eidos__fields.name"
    )
  )
}

export function columnNameFor(
  label: string,
  fields: readonly EidosFileFieldInfo[]
): string {
  const ascii = label
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
  const candidate = ascii
    ? /^[0-9]/.test(ascii)
      ? `field_${ascii}`
      : ascii
    : "field"
  const used = new Set(fields.map((field) => field.tableColumnName))
  if (!used.has(candidate)) return candidate
  let suffix = 2
  while (used.has(`${candidate}_${suffix}`)) suffix += 1
  return `${candidate}_${suffix}`
}
