import type { EidosFileConnection } from "./connection"
import {
  EIDOS_FILE_VIEW_ROW_ORDERS_INDEX,
  EIDOS_FILE_VIEW_ROW_ORDERS_TABLE,
} from "./constants"
import { EidosFileError } from "./errors"
import { assertEidosFileUuid, quoteIdentifier } from "./identifiers"

export const EIDOS_FILE_VIEW_ROW_ORDER_FEATURE = "eidos:view-row-order" as const
export const VIEW_ROW_ORDER_KEY_MAX_BYTES = 256 as const
export const VIEW_ROW_ORDER_KEY_SOFT_BYTES = 128 as const
export const VIEW_ROW_ORDER_REBALANCE_MAX_ROWS = 4096 as const
export const VIEW_ROW_ORDER_REORDER_ROWS_MAX = 500 as const

const BASE62_ALPHABET =
  "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz"
const BASE62_LENGTH = BASE62_ALPHABET.length
const BASE62_MID_CHAR = BASE62_ALPHABET[31]! // 'V'
const BASELINE_PREFIX = "V"
const BASELINE_SUFFIX = "M"

const BASE62_INDEX = new Map<string, number>(
  Array.from(BASE62_ALPHABET).map((char, index) => [char, index])
)

const VALID_ORDER_KEY_PATTERN = /^[0-9A-Za-z]{1,256}$/
export const VIEW_ROW_ORDER_DELETE_TRIGGER_PATTERN =
  /^eidos__view_row_order_delete__([0-9a-f]{32})$/

export const EIDOS_FILE_VIEW_ROW_ORDERS_DDL = `
CREATE TABLE ${EIDOS_FILE_VIEW_ROW_ORDERS_TABLE}(
  view_id TEXT NOT NULL COLLATE BINARY
    REFERENCES eidos__views(id) ON DELETE CASCADE,
  row_id TEXT NOT NULL COLLATE BINARY
    CHECK(length(CAST(row_id AS BLOB))=36 AND instr(row_id,char(0))=0
      AND substr(row_id,9,1)='-' AND substr(row_id,14,1)='-'
      AND substr(row_id,15,1)='7' AND substr(row_id,19,1)='-'
      AND substr(row_id,20,1) IN ('8','9','a','b') AND substr(row_id,24,1)='-'
      AND lower(row_id)=row_id AND length(CAST(replace(row_id,'-','') AS BLOB))=32
      AND replace(row_id,'-','') NOT GLOB '*[^0-9a-f]*'),
  order_key TEXT NOT NULL COLLATE BINARY
    CHECK(length(CAST(order_key AS BLOB)) BETWEEN 1 AND ${VIEW_ROW_ORDER_KEY_MAX_BYTES}
      AND order_key NOT GLOB '*[^0-9A-Za-z]*'
      AND substr(order_key, length(order_key), 1) <> '0'),
  updated_at TEXT NOT NULL
    CHECK(length(CAST(updated_at AS BLOB))=24
      AND updated_at GLOB
        '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]T[0-9][0-9]:[0-9][0-9]:[0-9][0-9].[0-9][0-9][0-9]Z'
      AND substr(updated_at,1,4)<>'0000'
      AND coalesce(
        strftime('%Y-%m-%dT%H:%M:%fZ',updated_at,'+0 seconds')=updated_at,0)),
  PRIMARY KEY(view_id, row_id)
) STRICT, WITHOUT ROWID;

CREATE INDEX ${EIDOS_FILE_VIEW_ROW_ORDERS_INDEX}
  ON ${EIDOS_FILE_VIEW_ROW_ORDERS_TABLE}(view_id, order_key COLLATE BINARY, row_id COLLATE BINARY);
`

export function isValidViewRowOrderKey(value: unknown): value is string {
  return (
    typeof value === "string" &&
    VALID_ORDER_KEY_PATTERN.test(value) &&
    value[value.length - 1] !== "0"
  )
}

export function viewRowOrderDeleteTriggerName(tableId: string): string {
  const canonical = assertEidosFileUuid(tableId, "Table ID")
  return `eidos__view_row_order_delete__${canonical.replace(/-/g, "")}`
}

export function viewRowOrderDeleteTriggerSql(
  tableId: string,
  physicalName: string
): string {
  const canonical = assertEidosFileUuid(tableId, "Table ID")
  const triggerName = viewRowOrderDeleteTriggerName(canonical)
  return `
CREATE TRIGGER ${quoteIdentifier(triggerName)}
AFTER DELETE ON ${quoteIdentifier(physicalName)}
BEGIN
  DELETE FROM ${EIDOS_FILE_VIEW_ROW_ORDERS_TABLE}
  WHERE row_id = OLD."_id"
    AND view_id IN (SELECT id FROM eidos__views WHERE table_id = '${canonical}');
END;
`
}

export function hasViewRowOrderFeature(
  connection: EidosFileConnection
): boolean {
  const row = connection.get<{
    version: string
    required: number
    config_json: string
  }>(
    "SELECT version, required, config_json FROM eidos__features WHERE name = ?",
    [EIDOS_FILE_VIEW_ROW_ORDER_FEATURE]
  )
  if (!row) return false
  if (row.version !== "1" || row.required !== 1 || row.config_json !== "{}") {
    throw new EidosFileError(
      "unsupported-feature",
      "Unsupported view row order feature declaration"
    )
  }
  return true
}

export function hasViewRowOrdersTable(
  connection: EidosFileConnection
): boolean {
  const row = connection.get<{ name: string }>(
    "SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?",
    [EIDOS_FILE_VIEW_ROW_ORDERS_TABLE]
  )
  return Boolean(row)
}

export function installViewRowOrderDeleteTrigger(
  connection: EidosFileConnection,
  tableId: string,
  physicalName: string
): void {
  const triggerName = viewRowOrderDeleteTriggerName(tableId)
  connection.exec(`DROP TRIGGER IF EXISTS ${quoteIdentifier(triggerName)}`)
  connection.exec(viewRowOrderDeleteTriggerSql(tableId, physicalName))
}

/**
 * Atomically installs the `eidos:view-row-order@1` required feature,
 * `eidos__view_row_orders` table + covering index, and delete cleanup triggers
 * for all non-virtual user tables. Safe to call repeatedly inside a write transaction.
 */
export function enableViewRowOrderFeature(
  connection: EidosFileConnection,
  userTables: Array<{ id: string; physicalName: string; isVirtual?: boolean }>
): void {
  if (!hasViewRowOrderFeature(connection)) {
    connection.run(
      "INSERT INTO eidos__features (name, version, required, config_json) VALUES (?, '1', 1, '{}')",
      [EIDOS_FILE_VIEW_ROW_ORDER_FEATURE]
    )
  }
  if (!hasViewRowOrdersTable(connection)) {
    connection.exec(EIDOS_FILE_VIEW_ROW_ORDERS_DDL)
  } else {
    const hasIndex = connection.get<{ name: string }>(
      "SELECT name FROM sqlite_master WHERE type = 'index' AND name = ?",
      [EIDOS_FILE_VIEW_ROW_ORDERS_INDEX]
    )
    if (!hasIndex) {
      connection.exec(
        `CREATE INDEX ${EIDOS_FILE_VIEW_ROW_ORDERS_INDEX}
           ON ${EIDOS_FILE_VIEW_ROW_ORDERS_TABLE}(view_id, order_key COLLATE BINARY, row_id COLLATE BINARY)`
      )
    }
  }
  for (const table of userTables) {
    if (table.isVirtual) continue
    const triggerName = viewRowOrderDeleteTriggerName(table.id)
    const exists = connection.get<{ name: string }>(
      "SELECT name FROM sqlite_master WHERE type = 'trigger' AND name = ?",
      [triggerName]
    )
    if (!exists) {
      installViewRowOrderDeleteTrigger(connection, table.id, table.physicalName)
    }
  }
}

/**
 * Virtual baseline order key derived from a canonical UUIDv7 Row ID.
 * Fixed 34 ASCII bytes (`'V' + hex32 + 'M'`), preserving `COLLATE BINARY` UUIDv7 order
 * while never ending in `'0'`.
 */
export function baselineViewRowOrderKey(rowId: string): string {
  const canonical = assertEidosFileUuid(rowId, "Row ID")
  return `${BASELINE_PREFIX}${canonical.replace(/-/g, "")}${BASELINE_SUFFIX}`
}

/** SQL expression computing the virtual baseline order key for a base table alias. */
export function baselineViewRowOrderKeySql(tableAlias = "base"): string {
  return `('${BASELINE_PREFIX}' || replace(${tableAlias}."_id", '-', '') || '${BASELINE_SUFFIX}')`
}

function digitAt(value: string, index: number): number {
  if (index >= value.length) return 0
  const digit = BASE62_INDEX.get(value[index]!)
  if (digit === undefined) {
    throw new EidosFileError(
      "invalid-value",
      `Invalid view row order key character: ${value[index]}`
    )
  }
  return digit
}

function appendAbove(prefix: string, lower: string, startIndex: number): string {
  let index = startIndex
  let result = prefix
  while (index < lower.length) {
    const digit = digitAt(lower, index)
    if (digit < BASE62_LENGTH - 1) {
      const mid = Math.floor((digit + BASE62_LENGTH) / 2)
      return result + BASE62_ALPHABET[mid]!
    }
    result += BASE62_ALPHABET[digit]!
    index += 1
  }
  return result + BASE62_MID_CHAR
}

/**
 * Computes a Base62 fractional order key strictly between `lower` and `upper`
 * under ASCII `COLLATE BINARY` order.
 *
 * Returns `null` when `lower >= upper` (equal-rank collision) or when the result
 * would exceed `VIEW_ROW_ORDER_KEY_MAX_BYTES`.
 */
export function orderKeyBetween(
  lower: string | null,
  upper: string | null
): string | null {
  if (lower !== null && !isValidViewRowOrderKey(lower)) {
    throw new EidosFileError("invalid-value", "Invalid lower order key")
  }
  if (upper !== null && !isValidViewRowOrderKey(upper)) {
    throw new EidosFileError("invalid-value", "Invalid upper order key")
  }
  if (lower === null && upper === null) return BASE62_MID_CHAR
  if (upper === null) {
    const key = appendAbove("", lower!, 0)
    return key.length <= VIEW_ROW_ORDER_KEY_MAX_BYTES ? key : null
  }
  const a = lower ?? ""
  if (a >= upper) return null

  let index = 0
  let prefix = ""
  while (true) {
    const dA = digitAt(a, index)
    const dB = digitAt(upper, index)
    if (dA === dB) {
      prefix += BASE62_ALPHABET[dA]!
      index += 1
      continue
    }
    if (dB - dA > 1) {
      const mid = Math.floor((dA + dB) / 2)
      const key = prefix + BASE62_ALPHABET[mid]!
      return key.length <= VIEW_ROW_ORDER_KEY_MAX_BYTES ? key : null
    }
    // Adjacent digits (dB === dA + 1): keep dA and step strictly above `a`.
    const key = appendAbove(prefix + BASE62_ALPHABET[dA]!, a, index + 1)
    return key.length <= VIEW_ROW_ORDER_KEY_MAX_BYTES ? key : null
  }
}

/**
 * Computes `count` strictly increasing Base62 order keys evenly distributed
 * between `lower` and `upper`. Returns `null` if `lower >= upper` or if any
 * generated key exceeds `maxBytes`.
 */
export function orderKeysBetween(
  lower: string | null,
  upper: string | null,
  count: number,
  maxBytes: number = VIEW_ROW_ORDER_KEY_MAX_BYTES
): string[] | null {
  if (!Number.isSafeInteger(count) || count < 0) {
    throw new EidosFileError("invalid-value", "Order key count must be >= 0")
  }
  if (count === 0) return []
  if (lower !== null && upper !== null && lower >= upper) return null
  if (count === 1) {
    const key = orderKeyBetween(lower, upper)
    return key !== null && key.length <= maxBytes ? [key] : null
  }
  const midIndex = Math.floor(count / 2)
  const midKey = orderKeyBetween(lower, upper)
  if (midKey === null || midKey.length > maxBytes) return null
  const left = orderKeysBetween(lower, midKey, midIndex, maxBytes)
  if (left === null) return null
  const right = orderKeysBetween(
    midKey,
    upper,
    count - midIndex - 1,
    maxBytes
  )
  if (right === null) return null
  return [...left, midKey, ...right]
}

export type BaselineRowIdSeekBound =
  | { kind: "all" }
  | { kind: "none" }
  | { kind: "bound"; op: ">" | ">=" | "<" | "<="; rowId: string }

function formatHex32AsUuid(hex: string): string {
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`
}

function isLowerHexDigit(char: string): boolean {
  const code = char.charCodeAt(0)
  return (code >= 48 && code <= 57) || (code >= 97 && code <= 102)
}

/**
 * Maps a keyset cursor's `orderKey` to the exact tightest `_id` primary-key
 * predicate for unmoved baseline rows (`'V' + hex32 + 'M'`).
 *
 * - `direction === "forward"`: matches all baseline rows with `baselineKey(rowId) > cursorKey`.
 * - `direction === "backward"`: matches all baseline rows with `baselineKey(rowId) < cursorKey`.
 */
export function baselineRowIdSeekBound(
  cursorKey: string,
  direction: "forward" | "backward"
): BaselineRowIdSeekBound {
  if (direction === "forward") {
    if (cursorKey < BASELINE_PREFIX) return { kind: "all" }
    if (cursorKey >= "W") return { kind: "none" }
    const suffix = cursorKey.slice(1)
    let prefix = ""
    for (let i = 0; i < 32; i += 1) {
      if (i >= suffix.length) {
        return {
          kind: "bound",
          op: ">=",
          rowId: formatHex32AsUuid(prefix.padEnd(32, "0")),
        }
      }
      const ch = suffix[i]!
      if (isLowerHexDigit(ch)) {
        prefix += ch
        continue
      }
      if (ch < "0") {
        return {
          kind: "bound",
          op: ">=",
          rowId: formatHex32AsUuid(prefix.padEnd(32, "0")),
        }
      }
      if (ch < "a") {
        // ASCII 'A'-'Z' lies strictly between '9' and 'a'.
        return {
          kind: "bound",
          op: ">=",
          rowId: formatHex32AsUuid(`${prefix}a`.padEnd(32, "0")),
        }
      }
      // ASCII 'g'-'z' lies strictly after 'f'; no hex digit at i satisfies >= ch.
      const maxAtPrefix = prefix.padEnd(32, "f")
      return {
        kind: "bound",
        op: ">",
        rowId: formatHex32AsUuid(maxAtPrefix),
      }
    }
    const rest = suffix.slice(32)
    return {
      kind: "bound",
      op: BASELINE_SUFFIX > rest ? ">=" : ">",
      rowId: formatHex32AsUuid(prefix),
    }
  }

  // direction === "backward": baselineKey(rowId) < cursorKey
  if (cursorKey <= BASELINE_PREFIX) return { kind: "none" }
  if (cursorKey >= "W") return { kind: "all" }
  const suffix = cursorKey.slice(1)
  let prefix = ""
  for (let i = 0; i < 32; i += 1) {
    if (i >= suffix.length) {
      return {
        kind: "bound",
        op: "<",
        rowId: formatHex32AsUuid(prefix.padEnd(32, "0")),
      }
    }
    const ch = suffix[i]!
    if (isLowerHexDigit(ch)) {
      prefix += ch
      continue
    }
    if (ch < "0") {
      return {
        kind: "bound",
        op: "<",
        rowId: formatHex32AsUuid(prefix.padEnd(32, "0")),
      }
    }
    if (ch < "a") {
      // Largest hex digit < 'A'..'Z' is '9'.
      return {
        kind: "bound",
        op: "<=",
        rowId: formatHex32AsUuid(`${prefix}9`.padEnd(32, "f")),
      }
    }
    // All hex digits are < 'g'..'z'.
    return {
      kind: "bound",
      op: "<=",
      rowId: formatHex32AsUuid(prefix.padEnd(32, "f")),
    }
  }
  const rest = suffix.slice(32)
  return {
    kind: "bound",
    op: BASELINE_SUFFIX < rest ? "<=" : "<",
    rowId: formatHex32AsUuid(prefix),
  }
}

export function compareBinaryStrings(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0
}
