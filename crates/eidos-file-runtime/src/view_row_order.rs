//! Runtime-layer manual view row ordering: placement, local rebalance,
//! dual-stream paging, and delete-undo position capture/restoration.

use std::cmp::Ordering;
use std::collections::{HashMap, HashSet};

use eidos_file_core::id::is_valid_uuidv7;
use eidos_file_core::naming::quote_identifier;
use eidos_file_core::view_row_order::{
    BaselineRowIdSeekBound, VIEW_ROW_ORDER_KEY_HARD_MAX, VIEW_ROW_ORDER_KEY_SOFT_MAX,
    VIEW_ROW_ORDER_REBALANCE_WINDOW_MAX, VIEW_ROW_ORDER_REORDER_ROWS_MAX, VIEW_ROW_ORDERS_TABLE,
    ViewRowPlacement, baseline_row_id_seek_bound, baseline_view_row_order_key,
    baseline_view_row_order_key_sql, enable_view_row_order_feature, has_view_row_orders_table,
    order_keys_between,
};
use rusqlite::{Connection, OptionalExtension, params, params_from_iter};

use crate::contract::{RuntimeErrorPayload, RuntimeResult};
use crate::undo::{SavedViewRowOrderEntry, ViewRowOrderUndoChange};

fn sql_err(e: rusqlite::Error) -> RuntimeErrorPayload {
    RuntimeErrorPayload::new("adapter-error", e.to_string())
}

pub(crate) fn manual_order_key_expr(table_sql: &str, view_id: &str) -> String {
    let baseline = baseline_view_row_order_key_sql(Some(table_sql));
    format!(
        "COALESCE((SELECT __eo.order_key FROM {VIEW_ROW_ORDERS_TABLE} __eo WHERE __eo.view_id = '{view_id}' AND __eo.row_id = {table_sql}.\"_id\"), {baseline})"
    )
}

pub(crate) fn view_has_explicit_orders(conn: &Connection, view_id: &str) -> RuntimeResult<bool> {
    if !has_view_row_orders_table(conn).map_err(RuntimeErrorPayload::from_core)? {
        return Ok(false);
    }
    let found: Option<i64> = conn
        .query_row(
            &format!("SELECT 1 FROM {VIEW_ROW_ORDERS_TABLE} WHERE view_id = ?1 LIMIT 1"),
            [view_id],
            |r| r.get(0),
        )
        .optional()
        .map_err(sql_err)?;
    Ok(found.is_some())
}

pub(crate) fn capture_deleted_row_orders(
    conn: &Connection,
    table_id: &str,
    row_ids: &[String],
) -> RuntimeResult<Vec<SavedViewRowOrderEntry>> {
    if row_ids.is_empty()
        || !has_view_row_orders_table(conn).map_err(RuntimeErrorPayload::from_core)?
    {
        return Ok(Vec::new());
    }
    let ph = vec!["?"; row_ids.len()].join(", ");
    let sql = format!(
        "SELECT o.view_id, o.row_id, o.order_key
           FROM {VIEW_ROW_ORDERS_TABLE} o
           JOIN eidos__views v ON v.id = o.view_id
          WHERE v.table_id = ?1 AND o.row_id IN ({ph})
          ORDER BY o.view_id, o.row_id"
    );
    let mut all_params: Vec<&str> = Vec::with_capacity(row_ids.len() + 1);
    all_params.push(table_id);
    for id in row_ids {
        all_params.push(id.as_str());
    }
    let mut stmt = conn.prepare(&sql).map_err(sql_err)?;
    let rows = stmt
        .query_map(params_from_iter(all_params), |r| {
            Ok(SavedViewRowOrderEntry {
                view_id: r.get(0)?,
                row_id: r.get(1)?,
                order_key: r.get(2)?,
            })
        })
        .map_err(sql_err)?;
    let mut out = Vec::new();
    for row in rows {
        out.push(row.map_err(sql_err)?);
    }
    Ok(out)
}

pub(crate) fn restore_deleted_row_orders(
    conn: &Connection,
    entries: &[SavedViewRowOrderEntry],
    instant: &str,
) -> RuntimeResult<()> {
    if entries.is_empty()
        || !has_view_row_orders_table(conn).map_err(RuntimeErrorPayload::from_core)?
    {
        return Ok(());
    }
    let mut exists_stmt = conn
        .prepare("SELECT 1 FROM eidos__views WHERE id = ?1")
        .map_err(sql_err)?;
    let mut upsert_stmt = conn
        .prepare(&format!(
            "INSERT INTO {VIEW_ROW_ORDERS_TABLE}(view_id, row_id, order_key, updated_at)
             VALUES(?1, ?2, ?3, ?4)
             ON CONFLICT(view_id, row_id) DO UPDATE SET order_key = excluded.order_key, updated_at = excluded.updated_at"
        ))
        .map_err(sql_err)?;
    for entry in entries {
        let view_exists: Option<i64> = exists_stmt
            .query_row([&entry.view_id], |r| r.get(0))
            .optional()
            .map_err(sql_err)?;
        if view_exists.is_some() {
            upsert_stmt
                .execute(params![
                    &entry.view_id,
                    &entry.row_id,
                    &entry.order_key,
                    instant
                ])
                .map_err(sql_err)?;
        }
    }
    Ok(())
}

pub(crate) fn apply_undo_reorder(
    conn: &Connection,
    table_id: &str,
    view_id: &str,
    changes: &[ViewRowOrderUndoChange],
    instant: &str,
) -> RuntimeResult<Vec<ViewRowOrderUndoChange>> {
    if changes.is_empty() {
        return Ok(Vec::new());
    }
    let view_table_id: Option<String> = conn
        .query_row(
            "SELECT table_id FROM eidos__views WHERE id = ?1",
            [view_id],
            |r| r.get(0),
        )
        .optional()
        .map_err(sql_err)?;
    if view_table_id.as_deref() != Some(table_id) {
        return Err(RuntimeErrorPayload::new(
            "conflict",
            "The View changed after this reorder",
        ));
    }
    let physical_table: Option<String> = conn
        .query_row(
            "SELECT physical_name FROM eidos__tables WHERE id = ?1",
            [table_id],
            |r| r.get(0),
        )
        .optional()
        .map_err(sql_err)?;
    let Some(physical_table) = physical_table else {
        return Err(RuntimeErrorPayload::new(
            "conflict",
            "The Table no longer exists for this reorder",
        ));
    };
    if !has_view_row_orders_table(conn).map_err(RuntimeErrorPayload::from_core)? {
        return Err(RuntimeErrorPayload::new(
            "conflict",
            "View row order table is no longer present",
        ));
    }

    // Validate all affected rows still exist and still hold their expected current order_key
    // before performing any write.
    let mut unique_ids: Vec<&str> = Vec::with_capacity(changes.len());
    let mut seen = HashSet::with_capacity(changes.len());
    for change in changes {
        if change.view_id != view_id {
            return Err(RuntimeErrorPayload::new(
                "conflict",
                "Undo entry view mismatch",
            ));
        }
        if seen.insert(change.row_id.as_str()) {
            unique_ids.push(change.row_id.as_str());
        }
    }
    let ph = vec!["?"; unique_ids.len()].join(", ");
    let table_q = quote_identifier(&physical_table).map_err(RuntimeErrorPayload::from_core)?;
    let existing_count: i64 = conn
        .query_row(
            &format!("SELECT count(*) FROM {table_q} WHERE \"_id\" IN ({ph})"),
            params_from_iter(unique_ids.iter()),
            |r| r.get(0),
        )
        .map_err(sql_err)?;
    if existing_count as usize != unique_ids.len() {
        return Err(RuntimeErrorPayload::new(
            "conflict",
            "Reordered row no longer exists",
        ));
    }

    let mut current_params: Vec<&str> = Vec::with_capacity(unique_ids.len() + 1);
    current_params.push(view_id);
    current_params.extend(unique_ids.iter().copied());
    let mut current_map: HashMap<String, String> = HashMap::with_capacity(unique_ids.len());
    {
        let mut stmt = conn
            .prepare(&format!(
                "SELECT row_id, order_key FROM {VIEW_ROW_ORDERS_TABLE}
                  WHERE view_id = ?1 AND row_id IN ({ph})"
            ))
            .map_err(sql_err)?;
        let rows = stmt
            .query_map(params_from_iter(current_params), |r| {
                Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?))
            })
            .map_err(sql_err)?;
        for row in rows {
            let (id, key) = row.map_err(sql_err)?;
            current_map.insert(id, key);
        }
    }
    for change in changes {
        let actual_key = current_map.get(&change.row_id);
        if actual_key != change.next_order_key.as_ref() {
            return Err(RuntimeErrorPayload::new(
                "conflict",
                "View row order changed after this operation",
            ));
        }
    }

    let mut del_stmt = conn
        .prepare(&format!(
            "DELETE FROM {VIEW_ROW_ORDERS_TABLE} WHERE view_id = ?1 AND row_id = ?2"
        ))
        .map_err(sql_err)?;
    let mut upsert_stmt = conn
        .prepare(&format!(
            "INSERT INTO {VIEW_ROW_ORDERS_TABLE}(view_id, row_id, order_key, updated_at)
             VALUES(?1, ?2, ?3, ?4)
             ON CONFLICT(view_id, row_id) DO UPDATE SET order_key = excluded.order_key, updated_at = excluded.updated_at"
        ))
        .map_err(sql_err)?;
    let mut inverse = Vec::with_capacity(changes.len());
    for change in changes {
        match &change.previous_order_key {
            Some(key) => {
                upsert_stmt
                    .execute(params![&change.view_id, &change.row_id, key, instant])
                    .map_err(sql_err)?;
            }
            None => {
                del_stmt
                    .execute(params![&change.view_id, &change.row_id])
                    .map_err(sql_err)?;
            }
        }
        inverse.push(ViewRowOrderUndoChange {
            view_id: change.view_id.clone(),
            row_id: change.row_id.clone(),
            previous_order_key: change.next_order_key.clone(),
            next_order_key: change.previous_order_key.clone(),
        });
    }
    Ok(inverse)
}

#[derive(Debug, Clone)]
pub(crate) struct OrderedRowEntry {
    pub row_id: String,
    pub order_key: String,
}

fn compare_ordered(a: &OrderedRowEntry, b: &OrderedRowEntry) -> Ordering {
    a.order_key
        .as_bytes()
        .cmp(b.order_key.as_bytes())
        .then_with(|| a.row_id.as_bytes().cmp(b.row_id.as_bytes()))
}

/// O(limit) dual-stream merge of explicit `eidos__view_row_orders` entries and
/// unmoved baseline rows ordered by `(order_key, _id)` in either direction.
pub(crate) fn scan_manual_order_dual_stream(
    conn: &Connection,
    physical_table: &str,
    view_id: &str,
    limit: usize,
    backward: bool,
    cursor: Option<(&str, &str)>,
) -> RuntimeResult<Vec<OrderedRowEntry>> {
    scan_manual_order_dual_stream_excluding(
        conn,
        physical_table,
        view_id,
        limit,
        backward,
        cursor,
        None,
    )
}

#[allow(clippy::too_many_arguments)]
fn scan_manual_order_dual_stream_excluding(
    conn: &Connection,
    physical_table: &str,
    view_id: &str,
    limit: usize,
    backward: bool,
    cursor: Option<(&str, &str)>,
    exclude: Option<&HashSet<String>>,
) -> RuntimeResult<Vec<OrderedRowEntry>> {
    if limit == 0 {
        return Ok(Vec::new());
    }
    let table_q = quote_identifier(physical_table).map_err(RuntimeErrorPayload::from_core)?;
    let dir = if backward { "DESC" } else { "ASC" };
    let cmp = if backward { "<" } else { ">" };
    let extra = exclude.map_or(0, HashSet::len);
    let batch = (limit + extra).clamp(16, 512);

    let mut explicit_cursor: Option<(String, String)> =
        cursor.map(|(k, id)| (k.to_string(), id.to_string()));
    let mut explicit_buf: Vec<OrderedRowEntry> = Vec::new();
    let mut explicit_pos = 0usize;
    let mut explicit_done = false;

    let mut base_cursor_id: Option<String> = None;
    let mut base_buf: Vec<OrderedRowEntry> = Vec::new();
    let mut base_pos = 0usize;
    let mut base_done = false;
    let initial_base_bound = cursor.map(|(k, id)| baseline_row_id_seek_bound(k, id, backward));
    if matches!(initial_base_bound, Some(BaselineRowIdSeekBound::None)) {
        base_done = true;
    }

    let fetch_explicit = |explicit_cursor: &mut Option<(String, String)>,
                          buf: &mut Vec<OrderedRowEntry>,
                          pos: &mut usize,
                          done: &mut bool|
     -> RuntimeResult<()> {
        buf.clear();
        *pos = 0;
        let rows: Vec<OrderedRowEntry> = if let Some((ck, cid)) = explicit_cursor.as_ref() {
            let sql = format!(
                "SELECT o.row_id, o.order_key
                   FROM {VIEW_ROW_ORDERS_TABLE} o
                   JOIN {table_q} b ON b.\"_id\" = o.row_id
                  WHERE o.view_id = ?1
                    AND (o.order_key {cmp} ?2 OR (o.order_key = ?2 AND o.row_id {cmp} ?3))
                  ORDER BY o.order_key {dir}, o.row_id {dir}
                  LIMIT ?4"
            );
            let mut stmt = conn.prepare(&sql).map_err(sql_err)?;
            let mapped = stmt
                .query_map(params![view_id, ck, cid, batch as i64], |r| {
                    Ok(OrderedRowEntry {
                        row_id: r.get(0)?,
                        order_key: r.get(1)?,
                    })
                })
                .map_err(sql_err)?;
            mapped
                .collect::<rusqlite::Result<Vec<_>>>()
                .map_err(sql_err)?
        } else {
            let sql = format!(
                "SELECT o.row_id, o.order_key
                   FROM {VIEW_ROW_ORDERS_TABLE} o
                   JOIN {table_q} b ON b.\"_id\" = o.row_id
                  WHERE o.view_id = ?1
                  ORDER BY o.order_key {dir}, o.row_id {dir}
                  LIMIT ?2"
            );
            let mut stmt = conn.prepare(&sql).map_err(sql_err)?;
            let mapped = stmt
                .query_map(params![view_id, batch as i64], |r| {
                    Ok(OrderedRowEntry {
                        row_id: r.get(0)?,
                        order_key: r.get(1)?,
                    })
                })
                .map_err(sql_err)?;
            mapped
                .collect::<rusqlite::Result<Vec<_>>>()
                .map_err(sql_err)?
        };
        if rows.len() < batch {
            *done = true;
        }
        if let Some(last) = rows.last() {
            *explicit_cursor = Some((last.order_key.clone(), last.row_id.clone()));
        }
        *buf = rows;
        Ok(())
    };

    let fetch_base = |base_cursor_id: &mut Option<String>,
                      buf: &mut Vec<OrderedRowEntry>,
                      pos: &mut usize,
                      done: &mut bool|
     -> RuntimeResult<()> {
        buf.clear();
        *pos = 0;
        let ids: Vec<String> = if let Some(last_id) = base_cursor_id.as_ref() {
            let sql = format!(
                "SELECT b.\"_id\"
                   FROM {table_q} b
                  WHERE b.\"_id\" {cmp} ?1
                    AND NOT EXISTS (
                      SELECT 1 FROM {VIEW_ROW_ORDERS_TABLE} o
                       WHERE o.view_id = ?2 AND o.row_id = b.\"_id\"
                    )
                  ORDER BY b.\"_id\" {dir}
                  LIMIT ?3"
            );
            let mut stmt = conn.prepare(&sql).map_err(sql_err)?;
            let mapped = stmt
                .query_map(params![last_id, view_id, batch as i64], |r| r.get(0))
                .map_err(sql_err)?;
            mapped
                .collect::<rusqlite::Result<Vec<_>>>()
                .map_err(sql_err)?
        } else {
            match initial_base_bound.as_ref() {
                Some(BaselineRowIdSeekBound::None) => {
                    *done = true;
                    return Ok(());
                }
                Some(BaselineRowIdSeekBound::Bound { op, row_id }) => {
                    let sql = format!(
                        "SELECT b.\"_id\"
                           FROM {table_q} b
                          WHERE b.\"_id\" {op} ?1
                            AND NOT EXISTS (
                              SELECT 1 FROM {VIEW_ROW_ORDERS_TABLE} o
                               WHERE o.view_id = ?2 AND o.row_id = b.\"_id\"
                            )
                          ORDER BY b.\"_id\" {dir}
                          LIMIT ?3"
                    );
                    let mut stmt = conn.prepare(&sql).map_err(sql_err)?;
                    let mapped = stmt
                        .query_map(params![row_id, view_id, batch as i64], |r| r.get(0))
                        .map_err(sql_err)?;
                    mapped
                        .collect::<rusqlite::Result<Vec<_>>>()
                        .map_err(sql_err)?
                }
                None | Some(BaselineRowIdSeekBound::All) => {
                    let sql = format!(
                        "SELECT b.\"_id\"
                           FROM {table_q} b
                          WHERE NOT EXISTS (
                            SELECT 1 FROM {VIEW_ROW_ORDERS_TABLE} o
                             WHERE o.view_id = ?1 AND o.row_id = b.\"_id\"
                          )
                          ORDER BY b.\"_id\" {dir}
                          LIMIT ?2"
                    );
                    let mut stmt = conn.prepare(&sql).map_err(sql_err)?;
                    let mapped = stmt
                        .query_map(params![view_id, batch as i64], |r| r.get(0))
                        .map_err(sql_err)?;
                    mapped
                        .collect::<rusqlite::Result<Vec<_>>>()
                        .map_err(sql_err)?
                }
            }
        };
        if ids.len() < batch {
            *done = true;
        }
        if let Some(last) = ids.last() {
            *base_cursor_id = Some(last.clone());
        }
        let mut rows = Vec::with_capacity(ids.len());
        for row_id in ids {
            let order_key =
                baseline_view_row_order_key(&row_id).map_err(RuntimeErrorPayload::from_core)?;
            rows.push(OrderedRowEntry { row_id, order_key });
        }
        *buf = rows;
        Ok(())
    };

    let mut merged = Vec::with_capacity(limit);
    while merged.len() < limit {
        if explicit_pos >= explicit_buf.len() && !explicit_done {
            fetch_explicit(
                &mut explicit_cursor,
                &mut explicit_buf,
                &mut explicit_pos,
                &mut explicit_done,
            )?;
        }
        if base_pos >= base_buf.len() && !base_done {
            fetch_base(
                &mut base_cursor_id,
                &mut base_buf,
                &mut base_pos,
                &mut base_done,
            )?;
        }
        let e = explicit_buf.get(explicit_pos);
        let b = base_buf.get(base_pos);
        let picked = match (e, b) {
            (None, None) => break,
            (Some(item), None) => {
                explicit_pos += 1;
                item.clone()
            }
            (None, Some(item)) => {
                base_pos += 1;
                item.clone()
            }
            (Some(ei), Some(bi)) => {
                let cmp_ord = compare_ordered(ei, bi);
                let pick_explicit = if backward {
                    cmp_ord != Ordering::Less
                } else {
                    cmp_ord != Ordering::Greater
                };
                if pick_explicit {
                    explicit_pos += 1;
                    ei.clone()
                } else {
                    base_pos += 1;
                    bi.clone()
                }
            }
        };
        if exclude.is_some_and(|set| set.contains(&picked.row_id)) {
            continue;
        }
        merged.push(picked);
    }
    Ok(merged)
}

fn effective_row_key(
    conn: &Connection,
    has_table: bool,
    view_id: &str,
    row_id: &str,
) -> RuntimeResult<String> {
    if has_table {
        let explicit: Option<String> = conn
            .query_row(
                &format!(
                    "SELECT order_key FROM {VIEW_ROW_ORDERS_TABLE} WHERE view_id = ?1 AND row_id = ?2"
                ),
                params![view_id, row_id],
                |r| r.get(0),
            )
            .optional()
            .map_err(sql_err)?;
        if let Some(key) = explicit {
            return Ok(key);
        }
    }
    baseline_view_row_order_key(row_id).map_err(RuntimeErrorPayload::from_core)
}

#[allow(clippy::too_many_arguments)]
fn query_neighbors_excluding(
    conn: &Connection,
    physical_table: &str,
    has_table: bool,
    view_id: &str,
    anchor: Option<(&str, &str)>,
    backward: bool,
    limit: usize,
    exclude: &HashSet<String>,
) -> RuntimeResult<Vec<OrderedRowEntry>> {
    if limit == 0 {
        return Ok(Vec::new());
    }
    if has_table {
        return scan_manual_order_dual_stream_excluding(
            conn,
            physical_table,
            view_id,
            limit,
            backward,
            anchor,
            Some(exclude),
        );
    }

    // Plain 1.0 file without eidos__view_row_orders: pure primary-key _id seek.
    let table_q = quote_identifier(physical_table).map_err(RuntimeErrorPayload::from_core)?;
    let dir = if backward { "DESC" } else { "ASC" };
    let fetch = limit + exclude.len() + 8;
    let bound = anchor.map(|(ak, aid)| baseline_row_id_seek_bound(ak, aid, backward));
    let ids: Vec<String> = match bound {
        Some(BaselineRowIdSeekBound::None) => Vec::new(),
        Some(BaselineRowIdSeekBound::Bound { op, row_id }) => {
            let sql = format!(
                "SELECT \"_id\" FROM {table_q} WHERE \"_id\" {op} ?1 ORDER BY \"_id\" {dir} LIMIT ?2"
            );
            let mut stmt = conn.prepare(&sql).map_err(sql_err)?;
            let mapped = stmt
                .query_map(params![row_id, fetch as i64], |r| r.get(0))
                .map_err(sql_err)?;
            mapped
                .collect::<rusqlite::Result<Vec<_>>>()
                .map_err(sql_err)?
        }
        None | Some(BaselineRowIdSeekBound::All) => {
            let sql = format!("SELECT \"_id\" FROM {table_q} ORDER BY \"_id\" {dir} LIMIT ?1");
            let mut stmt = conn.prepare(&sql).map_err(sql_err)?;
            let mapped = stmt
                .query_map(params![fetch as i64], |r| r.get(0))
                .map_err(sql_err)?;
            mapped
                .collect::<rusqlite::Result<Vec<_>>>()
                .map_err(sql_err)?
        }
    };

    let mut out = Vec::with_capacity(limit);
    for row_id in ids {
        if exclude.contains(&row_id) {
            continue;
        }
        let order_key =
            baseline_view_row_order_key(&row_id).map_err(RuntimeErrorPayload::from_core)?;
        out.push(OrderedRowEntry { row_id, order_key });
        if out.len() >= limit {
            break;
        }
    }
    Ok(out)
}

pub(crate) struct PlaceViewRowsResult {
    pub changed: bool,
    pub feature_installed: bool,
    pub affected_row_ids: Vec<String>,
    pub undo_changes: Vec<ViewRowOrderUndoChange>,
}

/// Places `row_ids` at `placement` within `view_id` inside an already-open write
/// transaction. Never modifies user-table `_updated_at`.
#[allow(clippy::too_many_arguments)]
pub(crate) fn place_view_rows_in_tx(
    conn: &Connection,
    table_id: &str,
    physical_table: &str,
    view_id: &str,
    row_ids: &[String],
    placement: &ViewRowPlacement,
    instant: &str,
    skip_end_if_already_at_tail: bool,
) -> RuntimeResult<PlaceViewRowsResult> {
    if row_ids.is_empty() {
        return Ok(PlaceViewRowsResult {
            changed: false,
            feature_installed: false,
            affected_row_ids: Vec::new(),
            undo_changes: Vec::new(),
        });
    }
    if row_ids.len() > VIEW_ROW_ORDER_REORDER_ROWS_MAX {
        return Err(RuntimeErrorPayload::new(
            "resource-limit",
            format!("Cannot reorder more than {VIEW_ROW_ORDER_REORDER_ROWS_MAX} rows at once"),
        ));
    }
    let mut move_set = HashSet::with_capacity(row_ids.len());
    for id in row_ids {
        if !is_valid_uuidv7(id) {
            return Err(RuntimeErrorPayload::new(
                "invalid-value",
                format!("Invalid Row ID: {id}"),
            ));
        }
        if !move_set.insert(id.clone()) {
            return Err(RuntimeErrorPayload::new(
                "invalid-value",
                "Duplicate Row IDs in reorder request",
            ));
        }
    }

    let table_q = quote_identifier(physical_table).map_err(RuntimeErrorPayload::from_core)?;
    let ph = vec!["?"; row_ids.len()].join(", ");
    let existing_count: i64 = conn
        .query_row(
            &format!("SELECT count(*) FROM {table_q} WHERE \"_id\" IN ({ph})"),
            params_from_iter(row_ids.iter()),
            |r| r.get(0),
        )
        .map_err(sql_err)?;
    if existing_count as usize != row_ids.len() {
        return Err(RuntimeErrorPayload::new(
            "not-found",
            "One or more Row IDs were not found in the table",
        ));
    }

    if let ViewRowPlacement::Before { anchor_row_id } | ViewRowPlacement::After { anchor_row_id } =
        placement
    {
        if !is_valid_uuidv7(anchor_row_id) {
            return Err(RuntimeErrorPayload::new(
                "invalid-value",
                format!("Invalid anchorRowId: {anchor_row_id}"),
            ));
        }
        if move_set.contains(anchor_row_id) {
            return Err(RuntimeErrorPayload::new(
                "invalid-value",
                "anchorRowId cannot be part of moved rowIds",
            ));
        }
        let anchor_exists: Option<i64> = conn
            .query_row(
                &format!("SELECT 1 FROM {table_q} WHERE \"_id\" = ?1"),
                [anchor_row_id],
                |r| r.get(0),
            )
            .optional()
            .map_err(sql_err)?;
        if anchor_exists.is_none() {
            return Err(RuntimeErrorPayload::new(
                "not-found",
                format!("Anchor row not found: {anchor_row_id}"),
            ));
        }
    }

    let has_table = has_view_row_orders_table(conn).map_err(RuntimeErrorPayload::from_core)?;

    // Determine immediate left/right neighbors around the target gap (excluding moved rows)
    let (left_neighbor, right_neighbor): (Option<OrderedRowEntry>, Option<OrderedRowEntry>) =
        match placement {
            ViewRowPlacement::Start => {
                let first = query_neighbors_excluding(
                    conn,
                    physical_table,
                    has_table,
                    view_id,
                    None,
                    false,
                    1,
                    &move_set,
                )?;
                (None, first.into_iter().next())
            }
            ViewRowPlacement::End => {
                let last = query_neighbors_excluding(
                    conn,
                    physical_table,
                    has_table,
                    view_id,
                    None,
                    true,
                    1,
                    &move_set,
                )?;
                (last.into_iter().next(), None)
            }
            ViewRowPlacement::Before { anchor_row_id } => {
                let ak = effective_row_key(conn, has_table, view_id, anchor_row_id)?;
                let prev = query_neighbors_excluding(
                    conn,
                    physical_table,
                    has_table,
                    view_id,
                    Some((&ak, anchor_row_id)),
                    true,
                    1,
                    &move_set,
                )?;
                (
                    prev.into_iter().next(),
                    Some(OrderedRowEntry {
                        row_id: anchor_row_id.clone(),
                        order_key: ak,
                    }),
                )
            }
            ViewRowPlacement::After { anchor_row_id } => {
                let ak = effective_row_key(conn, has_table, view_id, anchor_row_id)?;
                let next = query_neighbors_excluding(
                    conn,
                    physical_table,
                    has_table,
                    view_id,
                    Some((&ak, anchor_row_id)),
                    false,
                    1,
                    &move_set,
                )?;
                (
                    Some(OrderedRowEntry {
                        row_id: anchor_row_id.clone(),
                        order_key: ak,
                    }),
                    next.into_iter().next(),
                )
            }
        };

    // Tail optimization for rows.create(placement: end): if new rows are already
    // strictly after the current tail via their baseline keys, write nothing.
    if skip_end_if_already_at_tail && matches!(placement, ViewRowPlacement::End) {
        let already_at_tail = match &left_neighbor {
            None => true,
            Some(tail) => {
                let mut ok = true;
                for id in row_ids {
                    let bk =
                        baseline_view_row_order_key(id).map_err(RuntimeErrorPayload::from_core)?;
                    if bk.as_bytes() <= tail.order_key.as_bytes() {
                        ok = false;
                        break;
                    }
                }
                ok
            }
        };
        if already_at_tail {
            return Ok(PlaceViewRowsResult {
                changed: false,
                feature_installed: false,
                affected_row_ids: Vec::new(),
                undo_changes: Vec::new(),
            });
        }
    }

    // No-op detection: if moved rows are already in exact order strictly between
    // left_neighbor and right_neighbor, do nothing.
    if !skip_end_if_already_at_tail {
        let mut current_moved = Vec::with_capacity(row_ids.len());
        for id in row_ids {
            current_moved.push(OrderedRowEntry {
                row_id: id.clone(),
                order_key: effective_row_key(conn, has_table, view_id, id)?,
            });
        }
        let strictly_increasing = current_moved
            .windows(2)
            .all(|w| compare_ordered(&w[0], &w[1]) == Ordering::Less);
        let after_left = match (&left_neighbor, current_moved.first()) {
            (Some(l), Some(first)) => compare_ordered(l, first) == Ordering::Less,
            _ => true,
        };
        let before_right = match (current_moved.last(), &right_neighbor) {
            (Some(last), Some(r)) => compare_ordered(last, r) == Ordering::Less,
            _ => true,
        };
        if strictly_increasing && after_left && before_right {
            return Ok(PlaceViewRowsResult {
                changed: false,
                feature_installed: false,
                affected_row_ids: Vec::new(),
                undo_changes: Vec::new(),
            });
        }
    }

    // Fast path: assign keys strictly between left_neighbor and right_neighbor
    let lower_key = left_neighbor.as_ref().map(|e| e.order_key.as_str());
    let upper_key = right_neighbor.as_ref().map(|e| e.order_key.as_str());
    let mut assignments: Vec<(String, String)> = Vec::new();

    if let Some(keys) = order_keys_between(
        lower_key,
        upper_key,
        row_ids.len(),
        VIEW_ROW_ORDER_KEY_SOFT_MAX,
    )
    .map_err(RuntimeErrorPayload::from_core)?
    {
        for (id, key) in row_ids.iter().zip(keys) {
            assignments.push((id.clone(), key));
        }
    } else {
        // Local rebalance with doubling window (8 -> 16 -> ... -> 4096)
        let mut window_half = 4usize;
        let mut solved = false;
        while window_half * 2 <= VIEW_ROW_ORDER_REBALANCE_WINDOW_MAX {
            let mut left_rows = if let Some(ln) = &left_neighbor {
                let mut rows = query_neighbors_excluding(
                    conn,
                    physical_table,
                    has_table,
                    view_id,
                    Some((&ln.order_key, &ln.row_id)),
                    true,
                    window_half,
                    &move_set,
                )?;
                rows.reverse();
                rows.push(ln.clone());
                rows
            } else {
                Vec::new()
            };
            let mut right_rows = if let Some(rn) = &right_neighbor {
                let mut rows = vec![rn.clone()];
                rows.extend(query_neighbors_excluding(
                    conn,
                    physical_table,
                    has_table,
                    view_id,
                    Some((&rn.order_key, &rn.row_id)),
                    false,
                    window_half,
                    &move_set,
                )?);
                rows
            } else {
                Vec::new()
            };

            // Determine outer bounds strictly outside the rebalance window
            let left_bound = if let Some(first_left) = left_rows.first() {
                query_neighbors_excluding(
                    conn,
                    physical_table,
                    has_table,
                    view_id,
                    Some((&first_left.order_key, &first_left.row_id)),
                    true,
                    1,
                    &move_set,
                )?
                .into_iter()
                .next()
                .map(|e| e.order_key)
            } else {
                None
            };
            let right_bound = if let Some(last_right) = right_rows.last() {
                query_neighbors_excluding(
                    conn,
                    physical_table,
                    has_table,
                    view_id,
                    Some((&last_right.order_key, &last_right.row_id)),
                    false,
                    1,
                    &move_set,
                )?
                .into_iter()
                .next()
                .map(|e| e.order_key)
            } else {
                None
            };

            let total_rows = left_rows.len() + row_ids.len() + right_rows.len();
            if total_rows > VIEW_ROW_ORDER_REBALANCE_WINDOW_MAX {
                break;
            }
            if let Some(keys) = order_keys_between(
                left_bound.as_deref(),
                right_bound.as_deref(),
                total_rows,
                VIEW_ROW_ORDER_KEY_HARD_MAX,
            )
            .map_err(RuntimeErrorPayload::from_core)?
            {
                let mut all_ids = Vec::with_capacity(total_rows);
                all_ids.extend(left_rows.drain(..).map(|e| e.row_id));
                all_ids.extend(row_ids.iter().cloned());
                all_ids.extend(right_rows.drain(..).map(|e| e.row_id));
                assignments = all_ids.into_iter().zip(keys).collect();
                solved = true;
                break;
            }
            window_half *= 2;
        }
        if !solved {
            return Err(RuntimeErrorPayload::new(
                "resource-limit",
                format!(
                    "Local view row order rebalance exceeded maximum window of {VIEW_ROW_ORDER_REBALANCE_WINDOW_MAX} rows"
                ),
            ));
        }
    }

    // Lazily install eidos:view-row-order@1 on first actual write
    let feature_installed = !has_table;
    if !has_table {
        enable_view_row_order_feature(conn).map_err(RuntimeErrorPayload::from_core)?;
    }

    // Capture prior explicit order keys for undo
    let mut prev_map: HashMap<String, String> = HashMap::new();
    if has_table {
        let ph_a = vec!["?"; assignments.len()].join(", ");
        let mut p: Vec<&str> = Vec::with_capacity(assignments.len() + 1);
        p.push(view_id);
        for (id, _) in &assignments {
            p.push(id.as_str());
        }
        let mut stmt = conn
            .prepare(&format!(
                "SELECT row_id, order_key FROM {VIEW_ROW_ORDERS_TABLE} WHERE view_id = ?1 AND row_id IN ({ph_a})"
            ))
            .map_err(sql_err)?;
        let rows = stmt
            .query_map(params_from_iter(p), |r| {
                Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?))
            })
            .map_err(sql_err)?;
        for row in rows {
            let (id, key) = row.map_err(sql_err)?;
            prev_map.insert(id, key);
        }
    }

    let mut upsert = conn
        .prepare(&format!(
            "INSERT INTO {VIEW_ROW_ORDERS_TABLE}(view_id, row_id, order_key, updated_at)
             VALUES(?1, ?2, ?3, ?4)
             ON CONFLICT(view_id, row_id) DO UPDATE SET order_key = excluded.order_key, updated_at = excluded.updated_at"
        ))
        .map_err(sql_err)?;

    let mut affected_row_ids = Vec::with_capacity(assignments.len());
    let mut undo_changes = Vec::with_capacity(assignments.len());
    for (id, key) in assignments {
        upsert
            .execute(params![view_id, &id, &key, instant])
            .map_err(sql_err)?;
        let prev = prev_map.remove(&id);
        undo_changes.push(ViewRowOrderUndoChange {
            view_id: view_id.to_string(),
            row_id: id.clone(),
            previous_order_key: prev,
            next_order_key: Some(key),
        });
        affected_row_ids.push(id);
    }

    let _ = table_id;
    Ok(PlaceViewRowsResult {
        changed: true,
        feature_installed,
        affected_row_ids,
        undo_changes,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use eidos_file_core::query::{RowQuery, SortDirection, SortTerm};
    use eidos_file_core::rows::RowChange;
    use eidos_file_core::validate::ValidationLevel;
    use eidos_file_core::view_ops::{SavedViewQuery, ViewChange, ViewMutationRequest};
    use eidos_file_core::view_row_order::{RowViewPlacement, ViewRowPlacement};
    use serde_json::{Map, json};

    use crate::contract::{
        GetRecordNeighborsRequest, GetSchemaPageRequest, GetSnapshotRequest, GroupRequest,
        GroupRowsRequest, NegotiateRequest, ProjectionSpec, QueryRowsRequest,
        ReorderViewRowsRequest, RevertMutationRequest, RowMutationRequest, SchemaMutationRequest,
        SchemaPreflightRequest, ValidationRequest,
    };
    use crate::service::RustRuntimeService;

    #[test]
    fn rust_runtime_service_supports_full_view_row_order_lifecycle() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("rust-order.eidos");
        let mut svc = RustRuntimeService::create(&path, "Rust Order").unwrap();

        let neg = svc
            .negotiate(&NegotiateRequest {
                protocol: "eidos-runtime".into(),
                versions: vec!["1.0".into()],
            })
            .unwrap();
        assert_eq!(neg.capabilities["viewRowOrderVersion"], json!(1));

        // Create table with Title and Group fields
        let snap = svc.get_snapshot(&GetSnapshotRequest::default()).unwrap();
        let pre = svc
            .preflight_schema(&SchemaPreflightRequest {
                expected_revision: snap.revision,
                change: json!({
                    "kind": "create-table",
                    "clientKey": "t1",
                    "name": "Tasks",
                    "fields": [
                        { "clientKey": "fTitle", "name": "Title", "kind": "text" },
                        { "clientKey": "fGrp", "name": "Grp", "kind": "text" }
                    ],
                    "labelFieldClientKey": "fTitle"
                }),
            })
            .unwrap();
        let created_schema = svc
            .mutate_schema(&SchemaMutationRequest {
                plan_token: pre.plan_token,
                expected_revision: pre.base_revision,
                actions_hash: pre.actions_hash,
                confirm_lossy: None,
            })
            .unwrap();
        let page = svc
            .get_schema_page(&GetSchemaPageRequest {
                calendar_window_version: None,
                calendar_query_version: None,
                revision: created_schema.revision.clone(),
                limit: 100,
                cursor: None,
            })
            .unwrap();
        let table_id = page
            .objects
            .iter()
            .find(|o| o["object"] == "table" && o["name"] == "Tasks")
            .unwrap()["id"]
            .as_str()
            .unwrap()
            .to_string();
        let title_id = page
            .objects
            .iter()
            .find(|o| o["object"] == "field" && o["name"] == "Title")
            .unwrap()["id"]
            .as_str()
            .unwrap()
            .to_string();
        let grp_id = page
            .objects
            .iter()
            .find(|o| o["object"] == "field" && o["name"] == "Grp")
            .unwrap()["id"]
            .as_str()
            .unwrap()
            .to_string();

        // Create a saved grid view
        let view_res = svc
            .mutate_view(&ViewMutationRequest {
                expected_revision: created_schema.revision,
                calendar_query_version: None,
                calendar_window_version: None,
                changes: vec![ViewChange::CreateView {
                    client_key: "v1".into(),
                    table_id: table_id.clone(),
                    name: "All".into(),
                    view_type: "grid".into(),
                    query: SavedViewQuery::default(),
                    layout: json!({}),
                    position: "0".into(),
                }],
            })
            .unwrap();
        let view_id = view_res.created_views[0].view_id.clone();

        // Insert 3 rows A, B, C in the same group "G1"
        let make_vals = |t: &str| {
            let mut m = Map::new();
            m.insert(title_id.clone(), json!(t));
            m.insert(grp_id.clone(), json!("G1"));
            m
        };
        let inserted = svc
            .mutate_rows(&RowMutationRequest {
                creation_query: None,
                calendar: None,
                creation_context: None,
                table_id: table_id.clone(),
                expected_revision: view_res.revision,
                returning: None,
                changes: vec![
                    RowChange::Create {
                        client_key: "a".into(),
                        values: make_vals("A"),
                        placement: None,
                    },
                    RowChange::Create {
                        client_key: "b".into(),
                        values: make_vals("B"),
                        placement: None,
                    },
                    RowChange::Create {
                        client_key: "c".into(),
                        values: make_vals("C"),
                        placement: None,
                    },
                ],
            })
            .unwrap();
        let id_of = |k: &str| {
            inserted
                .created
                .iter()
                .find(|c| c.client_key == k)
                .unwrap()
                .row_id
                .clone()
        };
        let (ra, rb, rc) = (id_of("a"), id_of("b"), id_of("c"));

        // Move C to start -> [C, A, B]
        let reordered = svc
            .reorder_view_rows(&ReorderViewRowsRequest {
                view_id: view_id.clone(),
                row_ids: vec![rc.clone()],
                placement: ViewRowPlacement::Start,
                expected_revision: inserted.revision,
            })
            .unwrap();
        assert!(reordered.changed);
        assert!(reordered.undo_token.is_some());

        let read_titles = |svc: &mut RustRuntimeService, query: RowQuery| -> Vec<String> {
            svc.query_rows(&QueryRowsRequest {
                calendar: None,
                reference_instant: None,
                table_id: table_id.clone(),
                query,
                projection: ProjectionSpec {
                    fields: vec![title_id.clone()],
                    resolve_relations: Vec::new(),
                },
                limit: 10,
                offset: None,
                cursor: None,
                direction: None,
            })
            .unwrap()
            .rows
            .into_iter()
            .map(|r| r.values[0].as_str().unwrap().to_string())
            .collect()
        };
        let manual_q = RowQuery {
            filter: None,
            search: None,
            sort: None,
            manual_order_view_id: Some(view_id.clone()),
        };
        assert_eq!(read_titles(&mut svc, manual_q.clone()), vec!["C", "A", "B"]);

        // Explicit sort overrides manual order
        let sorted_q = RowQuery {
            filter: None,
            search: None,
            sort: Some(vec![SortTerm {
                field_id: title_id.clone(),
                direction: SortDirection::Asc,
                nulls: None,
            }]),
            manual_order_view_id: Some(view_id.clone()),
        };
        assert_eq!(read_titles(&mut svc, sorted_q), vec!["A", "B", "C"]);

        // Forward & backward cursor paging (limit=1)
        let p1 = svc
            .query_rows(&QueryRowsRequest {
                calendar: None,
                reference_instant: None,
                table_id: table_id.clone(),
                query: manual_q.clone(),
                projection: ProjectionSpec {
                    fields: vec![title_id.clone()],
                    resolve_relations: Vec::new(),
                },
                limit: 1,
                offset: None,
                cursor: None,
                direction: None,
            })
            .unwrap();
        assert_eq!(p1.rows[0].values[0], json!("C"));
        let p2 = svc
            .query_rows(&QueryRowsRequest {
                calendar: None,
                reference_instant: None,
                table_id: table_id.clone(),
                query: manual_q.clone(),
                projection: ProjectionSpec {
                    fields: vec![title_id.clone()],
                    resolve_relations: Vec::new(),
                },
                limit: 1,
                offset: None,
                cursor: p1.next_cursor.clone(),
                direction: Some("forward".into()),
            })
            .unwrap();
        assert_eq!(p2.rows[0].values[0], json!("A"));
        let p3 = svc
            .query_rows(&QueryRowsRequest {
                calendar: None,
                reference_instant: None,
                table_id: table_id.clone(),
                query: manual_q.clone(),
                projection: ProjectionSpec {
                    fields: vec![title_id.clone()],
                    resolve_relations: Vec::new(),
                },
                limit: 1,
                offset: None,
                cursor: p2.next_cursor.clone(),
                direction: Some("forward".into()),
            })
            .unwrap();
        assert_eq!(p3.rows[0].values[0], json!("B"));
        assert!(p3.next_cursor.is_none());
        let back2 = svc
            .query_rows(&QueryRowsRequest {
                calendar: None,
                reference_instant: None,
                table_id: table_id.clone(),
                query: manual_q.clone(),
                projection: ProjectionSpec {
                    fields: vec![title_id.clone()],
                    resolve_relations: Vec::new(),
                },
                limit: 1,
                offset: None,
                cursor: p3.previous_cursor.clone(),
                direction: Some("backward".into()),
            })
            .unwrap();
        assert_eq!(back2.rows[0].values[0], json!("A"));

        // get_row_index & get_record_neighbors reflect manual order [C, A, B]
        let idx_a = svc
            .get_row_index(&GetRecordNeighborsRequest {
                calendar: None,
                reference_instant: None,
                table_id: table_id.clone(),
                row_id: ra.clone(),
                query: manual_q.clone(),
            })
            .unwrap();
        assert_eq!(idx_a.as_deref(), Some("1"));
        let nb_a = svc
            .get_record_neighbors(&GetRecordNeighborsRequest {
                calendar: None,
                reference_instant: None,
                table_id: table_id.clone(),
                row_id: ra.clone(),
                query: manual_q.clone(),
            })
            .unwrap();
        assert_eq!(
            serde_json::to_value(&nb_a).unwrap(),
            json!({ "found": true, "previousId": rc, "nextId": rb })
        );

        // groupRows + queryGroupRows (1 row per page) preserves [C, A, B]
        let g = svc
            .group_rows(&GroupRequest {
                calendar: None,
                reference_instant: None,
                table_id: table_id.clone(),
                query: manual_q.clone(),
                group_by: vec![grp_id.clone()],
                aggregates: Vec::new(),
                projection: ProjectionSpec {
                    fields: vec![title_id.clone()],
                    resolve_relations: Vec::new(),
                },
                group_limit: 5,
                rows_per_group: 1,
                cursor: None,
                direction: None,
            })
            .unwrap();
        assert_eq!(g.groups[0].rows[0].values[0], json!("C"));
        let g2 = svc
            .query_group_rows(&GroupRowsRequest {
                calendar: None,
                reference_instant: None,
                cursor: g.groups[0].next_row_cursor.clone().unwrap(),
                limit: 1,
                direction: Some("forward".into()),
            })
            .unwrap();
        assert_eq!(g2.rows[0].values[0], json!("A"));
        let g3 = svc
            .query_group_rows(&GroupRowsRequest {
                calendar: None,
                reference_instant: None,
                cursor: g2.next_cursor.clone().unwrap(),
                limit: 1,
                direction: Some("forward".into()),
            })
            .unwrap();
        assert_eq!(g3.rows[0].values[0], json!("B"));

        // Create row D with placement before(A) -> [C, D, A, B]
        let created_d = svc
            .mutate_rows(&RowMutationRequest {
                creation_query: None,
                calendar: None,
                creation_context: None,
                table_id: table_id.clone(),
                expected_revision: reordered.revision,
                returning: None,
                changes: vec![RowChange::Create {
                    client_key: "d".into(),
                    values: make_vals("D"),
                    placement: Some(RowViewPlacement {
                        view_id: view_id.clone(),
                        placement: ViewRowPlacement::Before {
                            anchor_row_id: ra.clone(),
                        },
                    }),
                }],
            })
            .unwrap();
        assert_eq!(
            read_titles(&mut svc, manual_q.clone()),
            vec!["C", "D", "A", "B"]
        );

        // Undo & Redo reorder (undoing C->start puts C back at baseline; redo restores C at start)
        let undone_reorder = svc
            .revert_mutation(&RevertMutationRequest {
                undo_token: reordered.undo_token.clone().unwrap(),
                expected_revision: created_d.revision,
            })
            .unwrap();
        let redone_reorder = svc
            .revert_mutation(&RevertMutationRequest {
                undo_token: undone_reorder.undo_token.clone().unwrap(),
                expected_revision: undone_reorder.revision,
            })
            .unwrap();
        assert_eq!(
            read_titles(&mut svc, manual_q.clone()),
            vec!["C", "D", "A", "B"]
        );

        // Reversible delete of C + undo MUST restore C at position 0!
        let deleted_c = svc
            .mutate_rows_with_undo(&RowMutationRequest {
                creation_query: None,
                calendar: None,
                creation_context: None,
                table_id: table_id.clone(),
                expected_revision: redone_reorder.revision,
                returning: None,
                changes: vec![RowChange::Delete { row_id: rc.clone() }],
            })
            .unwrap();
        assert_eq!(read_titles(&mut svc, manual_q.clone()), vec!["D", "A", "B"]);
        let restored_c = svc
            .revert_mutation(&RevertMutationRequest {
                undo_token: deleted_c.undo_token.clone().unwrap(),
                expected_revision: deleted_c.revision,
            })
            .unwrap();
        assert!(restored_c.changed);
        assert_eq!(
            read_titles(&mut svc, manual_q.clone()),
            vec!["C", "D", "A", "B"]
        );

        // Stale undo token MUST fail with conflict (zero writes) if the row was moved again
        let t1 = svc
            .reorder_view_rows(&ReorderViewRowsRequest {
                view_id: view_id.clone(),
                row_ids: vec![rb.clone()],
                placement: ViewRowPlacement::Start,
                expected_revision: restored_c.revision,
            })
            .unwrap();
        assert_eq!(
            read_titles(&mut svc, manual_q.clone()),
            vec!["B", "C", "D", "A"]
        );
        let t2 = svc
            .reorder_view_rows(&ReorderViewRowsRequest {
                view_id: view_id.clone(),
                row_ids: vec![rb.clone()],
                placement: ViewRowPlacement::After {
                    anchor_row_id: ra.clone(),
                },
                expected_revision: t1.revision,
            })
            .unwrap();
        assert_eq!(
            read_titles(&mut svc, manual_q.clone()),
            vec!["C", "D", "A", "B"]
        );
        let stale_err = svc
            .revert_mutation(&RevertMutationRequest {
                undo_token: t1.undo_token.clone().unwrap(),
                expected_revision: t2.revision.clone(),
            })
            .unwrap_err();
        assert_eq!(stale_err.code, "conflict");
        assert_eq!(
            svc.get_snapshot(&GetSnapshotRequest::default())
                .unwrap()
                .revision,
            t2.revision
        );
        assert_eq!(
            read_titles(&mut svc, manual_q.clone()),
            vec!["C", "D", "A", "B"]
        );

        // Stale undo token MUST fail with conflict if the row was deleted (no orphan order row)
        let del_b = svc
            .mutate_rows(&RowMutationRequest {
                creation_query: None,
                calendar: None,
                creation_context: None,
                table_id: table_id.clone(),
                expected_revision: t2.revision,
                returning: None,
                changes: vec![RowChange::Delete { row_id: rb.clone() }],
            })
            .unwrap();
        let deleted_undo_err = svc
            .revert_mutation(&RevertMutationRequest {
                undo_token: t2.undo_token.clone().unwrap(),
                expected_revision: del_b.revision.clone(),
            })
            .unwrap_err();
        assert_eq!(deleted_undo_err.code, "conflict");
        let orphan_cnt: i64 = svc
            .connection()
            .query_row(
                &format!("SELECT count(*) FROM {VIEW_ROW_ORDERS_TABLE} WHERE row_id = ?1"),
                [&rb],
                |r| r.get(0),
            )
            .unwrap();
        assert_eq!(orphan_cnt, 0);

        // Explicit sort MUST still validate manualOrderViewId belongs to the queried table
        let pre2 = svc
            .preflight_schema(&SchemaPreflightRequest {
                expected_revision: del_b.revision,
                change: json!({
                    "kind": "create-table",
                    "clientKey": "t2",
                    "name": "Other",
                    "fields": [{ "clientKey": "fName", "name": "Name", "kind": "text" }],
                    "labelFieldClientKey": "fName"
                }),
            })
            .unwrap();
        let created_other = svc
            .mutate_schema(&SchemaMutationRequest {
                plan_token: pre2.plan_token,
                expected_revision: pre2.base_revision,
                actions_hash: pre2.actions_hash,
                confirm_lossy: None,
            })
            .unwrap();
        let page2 = svc
            .get_schema_page(&GetSchemaPageRequest {
                calendar_window_version: None,
                calendar_query_version: None,
                revision: created_other.revision.clone(),
                limit: 100,
                cursor: None,
            })
            .unwrap();
        let other_table_id = page2
            .objects
            .iter()
            .find(|o| o["object"] == "table" && o["name"] == "Other")
            .unwrap()["id"]
            .as_str()
            .unwrap()
            .to_string();
        let other_view_res = svc
            .mutate_view(&ViewMutationRequest {
                expected_revision: created_other.revision,
                calendar_query_version: None,
                calendar_window_version: None,
                changes: vec![ViewChange::CreateView {
                    client_key: "vOther".into(),
                    table_id: other_table_id,
                    name: "Other Grid".into(),
                    view_type: "grid".into(),
                    query: SavedViewQuery::default(),
                    layout: json!({}),
                    position: "0".into(),
                }],
            })
            .unwrap();
        let other_view_id = other_view_res.created_views[0].view_id.clone();
        let wrong_view_err = svc
            .query_rows(&QueryRowsRequest {
                calendar: None,
                reference_instant: None,
                table_id: table_id.clone(),
                query: RowQuery {
                    filter: None,
                    search: None,
                    sort: Some(vec![SortTerm {
                        field_id: title_id.clone(),
                        direction: SortDirection::Asc,
                        nulls: None,
                    }]),
                    manual_order_view_id: Some(other_view_id),
                },
                projection: ProjectionSpec {
                    fields: vec![title_id.clone()],
                    resolve_relations: Vec::new(),
                },
                limit: 10,
                offset: None,
                cursor: None,
                direction: None,
            })
            .unwrap_err();
        assert_eq!(wrong_view_err.code, "invalid-query");

        // Full validation passes
        let report = svc
            .validate(&ValidationRequest {
                level: ValidationLevel::Full,
                diagnostics_limit: 100,
            })
            .unwrap();
        assert!(report.valid, "diagnostics: {:?}", report.diagnostics);
        svc.close().unwrap();
    }

    #[test]
    fn rust_mid_table_seek_uses_primary_key_without_scan_or_temp_btree() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("rust-mid-seek.eidos");
        let mut svc = RustRuntimeService::create(&path, "Mid Seek").unwrap();

        let snap = svc.get_snapshot(&GetSnapshotRequest::default()).unwrap();
        let pre = svc
            .preflight_schema(&SchemaPreflightRequest {
                expected_revision: snap.revision,
                change: json!({
                    "kind": "create-table",
                    "clientKey": "t1",
                    "name": "Big",
                    "fields": [{ "clientKey": "fTitle", "name": "Title", "kind": "text" }],
                    "labelFieldClientKey": "fTitle"
                }),
            })
            .unwrap();
        let schema_res = svc
            .mutate_schema(&SchemaMutationRequest {
                plan_token: pre.plan_token,
                expected_revision: pre.base_revision,
                actions_hash: pre.actions_hash,
                confirm_lossy: None,
            })
            .unwrap();
        let page = svc
            .get_schema_page(&GetSchemaPageRequest {
                calendar_window_version: None,
                calendar_query_version: None,
                revision: schema_res.revision.clone(),
                limit: 100,
                cursor: None,
            })
            .unwrap();
        let table_id = page
            .objects
            .iter()
            .find(|o| o["object"] == "table" && o["name"] == "Big")
            .unwrap()["id"]
            .as_str()
            .unwrap()
            .to_string();
        let title_id = page
            .objects
            .iter()
            .find(|o| o["object"] == "field" && o["name"] == "Title")
            .unwrap()["id"]
            .as_str()
            .unwrap()
            .to_string();
        let view_res = svc
            .mutate_view(&ViewMutationRequest {
                expected_revision: schema_res.revision,
                calendar_query_version: None,
                calendar_window_version: None,
                changes: vec![ViewChange::CreateView {
                    client_key: "v1".into(),
                    table_id: table_id.clone(),
                    name: "All".into(),
                    view_type: "grid".into(),
                    query: SavedViewQuery::default(),
                    layout: json!({}),
                    position: "0".into(),
                }],
            })
            .unwrap();
        let view_id = view_res.created_views[0].view_id.clone();

        // Bulk-insert 20,000 rows directly into Big in one transaction with deterministic monotonic UUIDv7s
        let total = 20_000usize;
        let mut ids = Vec::with_capacity(total);
        {
            let tx = svc.connection().unchecked_transaction().unwrap();
            let mut stmt = tx
                .prepare("INSERT INTO \"Big\" (\"_id\", \"Title\", \"_created_at\", \"_updated_at\") VALUES (?1, ?2, '2026-10-01T00:00:00.000Z', '2026-10-01T00:00:00.000Z')")
                .unwrap();
            for i in 0..total {
                let id = format!("0198c72d-82b5-7000-8000-{i:012x}");
                stmt.execute(params![&id, format!("Row-{i}")]).unwrap();
                ids.push(id);
            }
            drop(stmt);
            tx.commit().unwrap();
        }

        // Verify EXPLAIN QUERY PLAN for plain-1.0 mid-anchor seek has NO SCAN and NO TEMP B-TREE
        let mid_idx = 10_000usize;
        let mid_id = &ids[mid_idx];
        let mid_key = baseline_view_row_order_key(mid_id).unwrap();
        let plain_bound = baseline_row_id_seek_bound(&mid_key, mid_id, true);
        if let BaselineRowIdSeekBound::Bound { op, row_id } = plain_bound {
            let plan_lines: Vec<String> = svc
                .connection()
                .prepare(&format!(
                    "EXPLAIN QUERY PLAN SELECT \"_id\" FROM \"Big\" WHERE \"_id\" {op} ?1 ORDER BY \"_id\" DESC LIMIT 9"
                ))
                .unwrap()
                .query_map([&row_id], |r| r.get::<_, String>(3))
                .unwrap()
                .collect::<rusqlite::Result<Vec<_>>>()
                .unwrap();
            let joined = plan_lines.join(" | ");
            assert!(
                !joined.contains("SCAN Big"),
                "unexpected table scan: {joined}"
            );
            assert!(
                !joined.contains("USE TEMP B-TREE"),
                "unexpected temp b-tree: {joined}"
            );
        } else {
            panic!("expected Bound for mid-table baseline key");
        }

        // 1. First-ever mid-table move (moves Row-0 before Row-10000)
        let rev0 = svc
            .get_snapshot(&GetSnapshotRequest::default())
            .unwrap()
            .revision;
        let move_res = svc
            .reorder_view_rows(&ReorderViewRowsRequest {
                view_id: view_id.clone(),
                row_ids: vec![ids[0].clone()],
                placement: ViewRowPlacement::Before {
                    anchor_row_id: ids[mid_idx].clone(),
                },
                expected_revision: rev0,
            })
            .unwrap();
        assert!(move_res.changed);

        // Verify EXPLAIN QUERY PLAN for post-feature baseline stream seek has NO SCAN and NO TEMP B-TREE
        let post_bound = baseline_row_id_seek_bound(&mid_key, mid_id, false);
        if let BaselineRowIdSeekBound::Bound { op, row_id } = post_bound {
            let plan_lines: Vec<String> = svc
                .connection()
                .prepare(&format!(
                    "EXPLAIN QUERY PLAN SELECT b.\"_id\" FROM \"Big\" b WHERE b.\"_id\" {op} ?1 AND NOT EXISTS (SELECT 1 FROM {VIEW_ROW_ORDERS_TABLE} o WHERE o.view_id = ?2 AND o.row_id = b.\"_id\") ORDER BY b.\"_id\" ASC LIMIT 16"
                ))
                .unwrap()
                .query_map(params![&row_id, &view_id], |r| r.get::<_, String>(3))
                .unwrap()
                .collect::<rusqlite::Result<Vec<_>>>()
                .unwrap();
            let joined = plan_lines.join(" | ");
            assert!(
                !joined.contains("SCAN b"),
                "unexpected table scan: {joined}"
            );
            assert!(
                !joined.contains("USE TEMP B-TREE"),
                "unexpected temp b-tree: {joined}"
            );
        }

        // 2. Mid-table insert (create Row-NEW before Row-10000, right after moved Row-0)
        let mut new_vals = Map::new();
        new_vals.insert(title_id.clone(), json!("Row-NEW"));
        let insert_res = svc
            .mutate_rows(&RowMutationRequest {
                creation_query: None,
                calendar: None,
                creation_context: None,
                table_id: table_id.clone(),
                expected_revision: move_res.revision,
                returning: None,
                changes: vec![RowChange::Create {
                    client_key: "mid-new".into(),
                    values: new_vals,
                    placement: Some(RowViewPlacement {
                        view_id: view_id.clone(),
                        placement: ViewRowPlacement::Before {
                            anchor_row_id: ids[mid_idx].clone(),
                        },
                    }),
                }],
            })
            .unwrap();
        let new_id = insert_res.created[0].row_id.clone();

        // Verify neighbors around Row-NEW: [Row-9999, Row-0, Row-NEW, Row-10000, Row-10001]
        let anchor_prev_id = &ids[mid_idx - 2];
        let anchor_prev_key = baseline_view_row_order_key(anchor_prev_id).unwrap();
        let around = scan_manual_order_dual_stream(
            svc.connection(),
            "Big",
            &view_id,
            5,
            false,
            Some((&anchor_prev_key, anchor_prev_id)),
        )
        .unwrap();
        let around_ids: Vec<&str> = around.iter().map(|e| e.row_id.as_str()).collect();
        assert_eq!(
            around_ids,
            vec![
                ids[mid_idx - 1].as_str(),
                ids[0].as_str(),
                new_id.as_str(),
                ids[mid_idx].as_str(),
                ids[mid_idx + 1].as_str(),
            ]
        );

        // Verify keyset pagination from start -> next page works cleanly via query_rows
        let manual_q = RowQuery {
            filter: None,
            search: None,
            sort: None,
            manual_order_view_id: Some(view_id.clone()),
        };
        let p1 = svc
            .query_rows(&QueryRowsRequest {
                calendar: None,
                reference_instant: None,
                table_id: table_id.clone(),
                query: manual_q.clone(),
                projection: ProjectionSpec {
                    fields: vec![title_id.clone()],
                    resolve_relations: Vec::new(),
                },
                limit: 3,
                offset: None,
                cursor: None,
                direction: None,
            })
            .unwrap();
        assert_eq!(
            p1.rows.iter().map(|r| r.id.as_str()).collect::<Vec<_>>(),
            vec![ids[1].as_str(), ids[2].as_str(), ids[3].as_str()]
        );
        let p2 = svc
            .query_rows(&QueryRowsRequest {
                calendar: None,
                reference_instant: None,
                table_id: table_id.clone(),
                query: manual_q,
                projection: ProjectionSpec {
                    fields: vec![title_id],
                    resolve_relations: Vec::new(),
                },
                limit: 3,
                offset: None,
                cursor: p1.next_cursor,
                direction: Some("forward".into()),
            })
            .unwrap();
        assert_eq!(
            p2.rows.iter().map(|r| r.id.as_str()).collect::<Vec<_>>(),
            vec![ids[4].as_str(), ids[5].as_str(), ids[6].as_str()]
        );
        svc.close().unwrap();
    }
}
