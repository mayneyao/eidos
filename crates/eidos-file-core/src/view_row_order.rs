//! First-party required feature `eidos:view-row-order@1`: sparse per-View
//! manual row ordering, Base62 fractional indexing, virtual baseline keys,
//! and delete-cleanup triggers.

use rusqlite::{Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use serde_json::Value as JsonValue;

use crate::error::{EidosError, Result};
use crate::id::is_valid_uuidv7;
use crate::model::load_tables;
use crate::naming::quote_identifier;

pub const VIEW_ROW_ORDER_FEATURE: &str = "eidos:view-row-order";
pub const VIEW_ROW_ORDER_FEATURE_VERSION: &str = "1";
pub const VIEW_ROW_ORDERS_TABLE: &str = "eidos__view_row_orders";
pub const VIEW_ROW_ORDERS_INDEX: &str = "eidos__view_row_orders_by_order";

pub const VIEW_ROW_ORDER_KEY_SOFT_MAX: usize = 128;
pub const VIEW_ROW_ORDER_KEY_HARD_MAX: usize = 256;
pub const VIEW_ROW_ORDER_REORDER_ROWS_MAX: usize = 500;
pub const VIEW_ROW_ORDER_REBALANCE_WINDOW_MAX: usize = 4_096;

const BASE62: &[u8; 62] = b"0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz";
const BASE62_MID_CHAR: char = 'V';
const BASELINE_PREFIX: char = 'V';
const BASELINE_SUFFIX: char = 'M';

pub const VIEW_ROW_ORDERS_DDL: &str = "
CREATE TABLE eidos__view_row_orders(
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
    CHECK(length(CAST(order_key AS BLOB)) BETWEEN 1 AND 256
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

CREATE INDEX eidos__view_row_orders_by_order
  ON eidos__view_row_orders(view_id, order_key COLLATE BINARY, row_id COLLATE BINARY);
";

/// Single-side anchor placement for view-level manual row ordering.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "position", rename_all = "lowercase")]
pub enum ViewRowPlacement {
    Start,
    End,
    Before {
        #[serde(rename = "anchorRowId")]
        anchor_row_id: String,
    },
    After {
        #[serde(rename = "anchorRowId")]
        anchor_row_id: String,
    },
}

/// Optional view placement attached to `RowChange::Create`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct RowViewPlacement {
    #[serde(rename = "viewId")]
    pub view_id: String,
    #[serde(flatten)]
    pub placement: ViewRowPlacement,
}

pub fn is_valid_view_row_order_key(key: &str) -> bool {
    let bytes = key.as_bytes();
    !bytes.is_empty()
        && bytes.len() <= VIEW_ROW_ORDER_KEY_HARD_MAX
        && bytes.iter().all(|b| b.is_ascii_alphanumeric())
        && bytes.last() != Some(&b'0')
}

pub fn baseline_view_row_order_key(row_id: &str) -> Result<String> {
    if !is_valid_uuidv7(row_id) {
        return Err(EidosError::InvalidValue(format!(
            "Row ID must be a canonical UUIDv7: {row_id}"
        )));
    }
    let mut out = String::with_capacity(34);
    out.push(BASELINE_PREFIX);
    for ch in row_id.chars() {
        if ch != '-' {
            out.push(ch);
        }
    }
    out.push(BASELINE_SUFFIX);
    Ok(out)
}

pub fn baseline_view_row_order_key_sql(table_qualifier: Option<&str>) -> String {
    match table_qualifier {
        Some(q) => {
            format!("('{BASELINE_PREFIX}' || replace({q}.\"_id\", '-', '') || '{BASELINE_SUFFIX}')")
        }
        None => {
            format!("('{BASELINE_PREFIX}' || replace(\"_id\", '-', '') || '{BASELINE_SUFFIX}')")
        }
    }
}

pub fn view_row_order_delete_trigger_name(table_id: &str) -> Result<String> {
    if !is_valid_uuidv7(table_id) {
        return Err(EidosError::InvalidValue(format!(
            "Table ID must be a canonical UUIDv7: {table_id}"
        )));
    }
    Ok(format!(
        "eidos__view_row_order_delete__{}",
        table_id.replace('-', "")
    ))
}

pub fn view_row_order_delete_trigger_sql(table_id: &str, physical_name: &str) -> Result<String> {
    let trigger_name = view_row_order_delete_trigger_name(table_id)?;
    let trigger_q = quote_identifier(&trigger_name)?;
    let table_q = quote_identifier(physical_name)?;
    Ok(format!(
        "CREATE TRIGGER {trigger_q}
AFTER DELETE ON {table_q}
BEGIN
  DELETE FROM {VIEW_ROW_ORDERS_TABLE}
  WHERE row_id = OLD.\"_id\"
    AND view_id IN (SELECT id FROM eidos__views WHERE table_id = '{table_id}');
END;"
    ))
}

pub fn has_view_row_order_feature(conn: &Connection) -> Result<bool> {
    let row: Option<(String, i64, String)> = conn
        .query_row(
            "SELECT version, required, config_json FROM eidos__features WHERE name = ?1",
            [VIEW_ROW_ORDER_FEATURE],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
        )
        .optional()?;
    match row {
        None => Ok(false),
        Some((version, required, config_json)) => {
            if version != VIEW_ROW_ORDER_FEATURE_VERSION || required != 1 || config_json != "{}" {
                return Err(EidosError::UnsupportedFeature(
                    "Unsupported view row order feature declaration".into(),
                ));
            }
            Ok(true)
        }
    }
}

pub fn has_view_row_orders_table(conn: &Connection) -> Result<bool> {
    let exists: Option<i64> = conn
        .query_row(
            "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?1",
            [VIEW_ROW_ORDERS_TABLE],
            |r| r.get(0),
        )
        .optional()?;
    Ok(exists.is_some())
}

pub fn install_view_row_order_delete_trigger(
    conn: &Connection,
    table_id: &str,
    physical_name: &str,
) -> Result<()> {
    let trigger_name = view_row_order_delete_trigger_name(table_id)?;
    let trigger_q = quote_identifier(&trigger_name)?;
    conn.execute_batch(&format!("DROP TRIGGER IF EXISTS {trigger_q};"))?;
    conn.execute_batch(&view_row_order_delete_trigger_sql(table_id, physical_name)?)?;
    Ok(())
}

pub fn ensure_view_row_order_trigger_for_table(
    conn: &Connection,
    table_id: &str,
    physical_name: &str,
) -> Result<()> {
    if !has_view_row_order_feature(conn)? {
        return Ok(());
    }
    let trigger_name = view_row_order_delete_trigger_name(table_id)?;
    let exists: Option<i64> = conn
        .query_row(
            "SELECT 1 FROM sqlite_master WHERE type = 'trigger' AND name = ?1",
            [&trigger_name],
            |r| r.get(0),
        )
        .optional()?;
    if exists.is_none() {
        install_view_row_order_delete_trigger(conn, table_id, physical_name)?;
    }
    Ok(())
}

pub fn recreate_view_row_order_trigger_for_table(
    conn: &Connection,
    table_id: &str,
    physical_name: &str,
) -> Result<()> {
    if !has_view_row_order_feature(conn)? {
        return Ok(());
    }
    install_view_row_order_delete_trigger(conn, table_id, physical_name)
}

fn is_virtual_table_settings(settings_json: &str) -> bool {
    serde_json::from_str::<JsonValue>(settings_json).is_ok_and(|s| {
        s.get("tableType").and_then(JsonValue::as_str) == Some("virtual")
            || s.get("vtabModule").and_then(JsonValue::as_str).is_some()
    })
}

/// Atomically installs `eidos:view-row-order@1`, `eidos__view_row_orders`, its
/// covering index, and delete-cleanup triggers for every non-virtual user table.
pub fn enable_view_row_order_feature(conn: &Connection) -> Result<()> {
    if !has_view_row_order_feature(conn)? {
        conn.execute(
            "INSERT INTO eidos__features(name, version, required, config_json) VALUES(?1, '1', 1, '{}')",
            [VIEW_ROW_ORDER_FEATURE],
        )?;
    }
    if !has_view_row_orders_table(conn)? {
        conn.execute_batch(VIEW_ROW_ORDERS_DDL)?;
    } else {
        let has_index: Option<i64> = conn
            .query_row(
                "SELECT 1 FROM sqlite_master WHERE type = 'index' AND name = ?1",
                [VIEW_ROW_ORDERS_INDEX],
                |r| r.get(0),
            )
            .optional()?;
        if has_index.is_none() {
            conn.execute_batch(&format!(
                "CREATE INDEX {VIEW_ROW_ORDERS_INDEX}
                   ON {VIEW_ROW_ORDERS_TABLE}(view_id, order_key COLLATE BINARY, row_id COLLATE BINARY);"
            ))?;
        }
    }
    for table in load_tables(conn)? {
        if is_virtual_table_settings(&table.settings_json) {
            continue;
        }
        ensure_view_row_order_trigger_for_table(conn, &table.id, &table.physical_name)?;
    }
    Ok(())
}

fn digit_index(byte: u8) -> Result<usize> {
    match byte {
        b'0'..=b'9' => Ok((byte - b'0') as usize),
        b'A'..=b'Z' => Ok((byte - b'A') as usize + 10),
        b'a'..=b'z' => Ok((byte - b'a') as usize + 36),
        _ => Err(EidosError::InvalidValue(format!(
            "Invalid view row order key byte: {byte}"
        ))),
    }
}

fn digit_at(bytes: &[u8], index: usize) -> Result<usize> {
    if index >= bytes.len() {
        Ok(0)
    } else {
        digit_index(bytes[index])
    }
}

fn append_above(mut prefix: String, lower: &[u8], mut index: usize) -> Result<String> {
    while index < lower.len() {
        let digit = digit_at(lower, index)?;
        if digit < BASE62.len() - 1 {
            let mid = (digit + BASE62.len()) / 2;
            prefix.push(BASE62[mid] as char);
            return Ok(prefix);
        }
        prefix.push(BASE62[digit] as char);
        index += 1;
    }
    prefix.push(BASE62_MID_CHAR);
    Ok(prefix)
}

/// Computes a Base62 fractional order key strictly between `lower` and `upper`
/// under ASCII `COLLATE BINARY` order. Returns `Ok(None)` when `lower >= upper`
/// or when the generated key would exceed `VIEW_ROW_ORDER_KEY_HARD_MAX`.
pub fn order_key_between(lower: Option<&str>, upper: Option<&str>) -> Result<Option<String>> {
    if let Some(l) = lower
        && !is_valid_view_row_order_key(l)
    {
        return Err(EidosError::InvalidValue("Invalid lower order key".into()));
    }
    if let Some(u) = upper
        && !is_valid_view_row_order_key(u)
    {
        return Err(EidosError::InvalidValue("Invalid upper order key".into()));
    }
    if lower.is_none() && upper.is_none() {
        return Ok(Some(BASE62_MID_CHAR.to_string()));
    }
    let Some(upper_str) = upper else {
        let key = append_above(String::new(), lower.unwrap().as_bytes(), 0)?;
        return Ok((key.len() <= VIEW_ROW_ORDER_KEY_HARD_MAX).then_some(key));
    };
    let lower_str = lower.unwrap_or("");
    if lower_str >= upper_str {
        return Ok(None);
    }

    let a = lower_str.as_bytes();
    let b = upper_str.as_bytes();
    let mut index = 0usize;
    let mut prefix = String::new();
    loop {
        let d_a = digit_at(a, index)?;
        let d_b = digit_at(b, index)?;
        if d_a == d_b {
            prefix.push(BASE62[d_a] as char);
            index += 1;
            continue;
        }
        if d_b - d_a > 1 {
            let mid = (d_a + d_b) / 2;
            prefix.push(BASE62[mid] as char);
            return Ok((prefix.len() <= VIEW_ROW_ORDER_KEY_HARD_MAX).then_some(prefix));
        }
        prefix.push(BASE62[d_a] as char);
        let key = append_above(prefix, a, index + 1)?;
        return Ok((key.len() <= VIEW_ROW_ORDER_KEY_HARD_MAX).then_some(key));
    }
}

/// Computes `count` strictly increasing Base62 order keys evenly distributed
/// between `lower` and `upper`, respecting `max_bytes`.
pub fn order_keys_between(
    lower: Option<&str>,
    upper: Option<&str>,
    count: usize,
    max_bytes: usize,
) -> Result<Option<Vec<String>>> {
    if count == 0 {
        return Ok(Some(Vec::new()));
    }
    if let (Some(l), Some(u)) = (lower, upper)
        && l >= u
    {
        return Ok(None);
    }
    if count == 1 {
        let Some(key) = order_key_between(lower, upper)? else {
            return Ok(None);
        };
        return Ok((key.len() <= max_bytes).then(|| vec![key]));
    }
    let mid_index = count / 2;
    let Some(mid_key) = order_key_between(lower, upper)? else {
        return Ok(None);
    };
    if mid_key.len() > max_bytes {
        return Ok(None);
    }
    let Some(mut left) = order_keys_between(lower, Some(&mid_key), mid_index, max_bytes)? else {
        return Ok(None);
    };
    let Some(right) = order_keys_between(Some(&mid_key), upper, count - mid_index - 1, max_bytes)?
    else {
        return Ok(None);
    };
    left.push(mid_key);
    left.extend(right);
    Ok(Some(left))
}

/// Tightest primary-key `_id` predicate for unmoved baseline rows (`'V' + hex32 + 'M'`)
/// relative to a keyset cursor `(cursor_key, cursor_row_id)`.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum BaselineRowIdSeekBound {
    All,
    None,
    Bound { op: &'static str, row_id: String },
}

fn format_hex32_as_uuid(hex: &str) -> String {
    format!(
        "{}-{}-{}-{}-{}",
        &hex[0..8],
        &hex[8..12],
        &hex[12..16],
        &hex[16..20],
        &hex[20..32]
    )
}

fn pad_hex32(prefix: &str, fill: char) -> String {
    let mut s = String::with_capacity(32);
    s.push_str(prefix);
    while s.len() < 32 {
        s.push(fill);
    }
    format_hex32_as_uuid(&s)
}

fn is_lower_hex(b: u8) -> bool {
    b.is_ascii_digit() || (b'a'..=b'f').contains(&b)
}

/// Maps a keyset cursor `(cursor_key, cursor_row_id)` to the exact tightest
/// primary-key `_id` predicate for unmoved baseline rows (`'V' + hex32 + 'M'`).
///
/// - `backward == false`: matches all baseline rows with `(baselineKey(id), id) > (cursor_key, cursor_row_id)`.
/// - `backward == true`:  matches all baseline rows with `(baselineKey(id), id) < (cursor_key, cursor_row_id)`.
pub fn baseline_row_id_seek_bound(
    cursor_key: &str,
    cursor_row_id: &str,
    backward: bool,
) -> BaselineRowIdSeekBound {
    let bytes = cursor_key.as_bytes();
    if !backward {
        if cursor_key < "V" {
            return BaselineRowIdSeekBound::All;
        }
        if cursor_key >= "W" {
            return BaselineRowIdSeekBound::None;
        }
        let suffix = &bytes[1..];
        let mut prefix = String::with_capacity(32);
        for i in 0..32 {
            if i >= suffix.len() {
                return BaselineRowIdSeekBound::Bound {
                    op: ">=",
                    row_id: pad_hex32(&prefix, '0'),
                };
            }
            let ch = suffix[i];
            if is_lower_hex(ch) {
                prefix.push(ch as char);
                continue;
            }
            if ch < b'0' {
                return BaselineRowIdSeekBound::Bound {
                    op: ">=",
                    row_id: pad_hex32(&prefix, '0'),
                };
            }
            if ch < b'a' {
                let mut next_prefix = prefix;
                next_prefix.push('a');
                return BaselineRowIdSeekBound::Bound {
                    op: ">=",
                    row_id: pad_hex32(&next_prefix, '0'),
                };
            }
            return BaselineRowIdSeekBound::Bound {
                op: ">",
                row_id: pad_hex32(&prefix, 'f'),
            };
        }
        let rest = &cursor_key[33..];
        let row_id = format_hex32_as_uuid(&prefix);
        let op = if "M" > rest || ("M" == rest && row_id.as_str() > cursor_row_id) {
            ">="
        } else {
            ">"
        };
        return BaselineRowIdSeekBound::Bound { op, row_id };
    }

    // backward == true: (baselineKey(id), id) < (cursor_key, cursor_row_id)
    if cursor_key <= "V" {
        return BaselineRowIdSeekBound::None;
    }
    if cursor_key >= "W" {
        return BaselineRowIdSeekBound::All;
    }
    let suffix = &bytes[1..];
    let mut prefix = String::with_capacity(32);
    for i in 0..32 {
        if i >= suffix.len() {
            return BaselineRowIdSeekBound::Bound {
                op: "<",
                row_id: pad_hex32(&prefix, '0'),
            };
        }
        let ch = suffix[i];
        if is_lower_hex(ch) {
            prefix.push(ch as char);
            continue;
        }
        if ch < b'0' {
            return BaselineRowIdSeekBound::Bound {
                op: "<",
                row_id: pad_hex32(&prefix, '0'),
            };
        }
        if ch < b'a' {
            let mut next_prefix = prefix;
            next_prefix.push('9');
            return BaselineRowIdSeekBound::Bound {
                op: "<=",
                row_id: pad_hex32(&next_prefix, 'f'),
            };
        }
        return BaselineRowIdSeekBound::Bound {
            op: "<=",
            row_id: pad_hex32(&prefix, 'f'),
        };
    }
    let rest = &cursor_key[33..];
    let row_id = format_hex32_as_uuid(&prefix);
    let op = if "M" < rest || ("M" == rest && row_id.as_str() < cursor_row_id) {
        "<="
    } else {
        "<"
    };
    BaselineRowIdSeekBound::Bound { op, row_id }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::ddl::{configure_connection, create_eidos_file};
    use crate::validate::{ValidationLevel, validate};

    #[test]
    fn baseline_seek_bound_maps_keys_to_tight_primary_key_predicates() {
        let id_a = "0198c72d-82b5-7000-8000-000000000001";
        let id_b = "0198c72d-82b5-7000-8000-000000000002";
        let key_b = baseline_view_row_order_key(id_b).unwrap();

        assert_eq!(
            baseline_row_id_seek_bound("U", id_a, false),
            BaselineRowIdSeekBound::All
        );
        assert_eq!(
            baseline_row_id_seek_bound("W", id_a, false),
            BaselineRowIdSeekBound::None
        );
        assert_eq!(
            baseline_row_id_seek_bound("V", id_a, true),
            BaselineRowIdSeekBound::None
        );
        assert_eq!(
            baseline_row_id_seek_bound("W", id_a, true),
            BaselineRowIdSeekBound::All
        );
        // Exact baseline of id_b with cursor_row_id == id_b -> strictly > / <
        assert_eq!(
            baseline_row_id_seek_bound(&key_b, id_b, false),
            BaselineRowIdSeekBound::Bound {
                op: ">",
                row_id: id_b.to_string(),
            }
        );
        assert_eq!(
            baseline_row_id_seek_bound(&key_b, id_b, true),
            BaselineRowIdSeekBound::Bound {
                op: "<",
                row_id: id_b.to_string(),
            }
        );
        // Equal-to-baseline tie: explicit row id_a < id_b has order_key == baseline(id_b)
        // Forward from (key_b, id_a) MUST include id_b (>= id_b)!
        assert_eq!(
            baseline_row_id_seek_bound(&key_b, id_a, false),
            BaselineRowIdSeekBound::Bound {
                op: ">=",
                row_id: id_b.to_string(),
            }
        );
    }

    #[test]
    fn base62_order_keys_strictly_increase_and_never_end_in_zero() {
        let mid = order_key_between(None, None).unwrap().unwrap();
        assert_eq!(mid, "V");
        let before = order_key_between(None, Some(&mid)).unwrap().unwrap();
        let after = order_key_between(Some(&mid), None).unwrap().unwrap();
        assert!(before < mid && mid < after);
        assert!(is_valid_view_row_order_key(&before));
        assert!(is_valid_view_row_order_key(&after));

        // Equal-rank returns None
        assert_eq!(order_key_between(Some("K"), Some("K")).unwrap(), None);
        assert_eq!(order_key_between(Some("L"), Some("K")).unwrap(), None);

        // Batch generation preserves strict order
        let batch = order_keys_between(Some("A"), Some("B"), 25, VIEW_ROW_ORDER_KEY_SOFT_MAX)
            .unwrap()
            .unwrap();
        assert_eq!(batch.len(), 25);
        assert!("A" < batch[0].as_str());
        assert!(batch.last().unwrap().as_str() < "B");
        for pair in batch.windows(2) {
            assert!(pair[0] < pair[1]);
            assert!(is_valid_view_row_order_key(&pair[0]));
            assert!(is_valid_view_row_order_key(&pair[1]));
        }
    }

    #[test]
    fn enable_feature_passes_full_validation() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("order-test.eidos");
        create_eidos_file(&path, Some("Order Test")).unwrap();
        let conn = Connection::open(&path).unwrap();
        configure_connection(&conn).unwrap();
        assert!(!has_view_row_order_feature(&conn).unwrap());
        enable_view_row_order_feature(&conn).unwrap();
        assert!(has_view_row_order_feature(&conn).unwrap());
        assert!(has_view_row_orders_table(&conn).unwrap());
        let report = validate(&conn, ValidationLevel::Full, 100).unwrap();
        assert!(report.valid, "diagnostics: {:?}", report.diagnostics);
    }
}
