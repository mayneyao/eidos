//! Native SQL aggregation (`aggregate`) and SQL `GROUP BY` (`groupRows` / `queryGroupRows`).
//!
//! Unlike the JS runtime (which scans logical rows into JS memory and hits
//! `maxResultBytes` on 100k-row `groupRows`), this module compiles directly to
//! single-pass SQLite `SELECT COUNT(*), SUM(...), AVG(...), MIN(...), MAX(...)`
//! and `GROUP BY` queries.

use std::collections::HashMap;

use eidos_file_core::model::{FieldMeta, FieldType, FormulaFieldMeta, TableMeta};
use eidos_file_core::naming::quote_identifier;
use eidos_file_core::query::{RowQuery, compile_query};
use rusqlite::types::Value as SqlValue;
use rusqlite::{Connection, params_from_iter};
use serde_json::Value as JsonValue;

use crate::contract::{
    AggregateItem, AggregateResponse, AggregateResult, ColumnStatistics, RuntimeErrorPayload,
    RuntimeResult,
};
use crate::formula::{FORMULA_CALENDAR_CTE, compile_formula_expression};

fn sql_value_to_logical(value: SqlValue, field: &FieldMeta) -> JsonValue {
    match value {
        SqlValue::Null => JsonValue::Null,
        SqlValue::Integer(i) => match field.field_type {
            FieldType::Integer => JsonValue::String(i.to_string()),
            FieldType::Checkbox => JsonValue::Bool(i != 0),
            FieldType::Number => serde_json::json!(i as f64),
            _ => JsonValue::String(i.to_string()),
        },
        SqlValue::Real(f) => {
            if !f.is_finite() {
                JsonValue::Null
            } else {
                let norm = if f == 0.0 { 0.0 } else { f };
                serde_json::json!(norm)
            }
        }
        SqlValue::Text(s) => match field.field_type {
            FieldType::MultiSelect | FieldType::Relation | FieldType::File => {
                serde_json::from_str(&s).unwrap_or(JsonValue::String(s))
            }
            _ => JsonValue::String(s),
        },
        SqlValue::Blob(_) => JsonValue::Null,
    }
}

pub fn field_sql_expr(
    field: &FieldMeta,
    all_fields: &[FieldMeta],
    formula_defs: &HashMap<String, FormulaFieldMeta>,
    uses_today: &mut bool,
) -> RuntimeResult<String> {
    if formula_defs.contains_key(&field.id) || field.field_type == FieldType::Formula {
        let def = formula_defs.get(&field.id).ok_or_else(|| {
            RuntimeErrorPayload::new("corrupt-file", format!("Missing formula for {}", field.id))
        })?;
        let compiled = compile_formula_expression(
            &def.source_text,
            all_fields,
            formula_defs,
            Some(&field.id),
            None,
        )
        .map_err(|d| RuntimeErrorPayload::new(d.code, d.message.unwrap_or_default()))?;
        if compiled.uses_today {
            *uses_today = true;
        }
        return Ok(format!("({})", compiled.sql));
    }
    let phys = field.physical_name.as_deref().ok_or_else(|| {
        RuntimeErrorPayload::new(
            "invalid-query",
            format!(
                "Field {} is virtual and cannot be aggregated directly",
                field.name
            ),
        )
    })?;
    quote_identifier(phys).map_err(RuntimeErrorPayload::from_core)
}

pub(crate) fn compile_predicates(
    conn: &Connection,
    table: &TableMeta,
    fields: &[FieldMeta],
    schema: &crate::service::CachedSchema,
    query: &RowQuery,
    uses_today: &mut bool,
) -> RuntimeResult<eidos_file_core::query::CompiledQuery> {
    let predicate = RowQuery {
        filter: query.filter.clone(),
        search: query.search.clone(),
        sort: None,
        manual_order_view_id: None,
    };
    if predicate.filter.is_none() && predicate.search.is_none() {
        return compile_query(table, fields, &predicate).map_err(RuntimeErrorPayload::from_core);
    }
    let filter = serde_json::to_value(&predicate.filter)
        .map_err(|e| RuntimeErrorPayload::new("invalid-query", e.to_string()))?;
    let mut typed = fields.to_vec();
    let mut expressions = HashMap::new();
    let mut list_elements = HashMap::new();
    let settings: JsonValue = serde_json::from_str(&table.settings_json).unwrap_or_default();
    let external = settings["tableType"] == "virtual" || settings["vtabModule"].is_string();
    for field in &mut typed {
        let external_datetime = external
            && schema.logical_type(field)? == FieldType::Datetime
            && eidos_file_core::schema_ops::view_query_uses_field(&filter, &field.id);
        if !external_datetime && !matches!(field.field_type, FieldType::Lookup | FieldType::Formula)
        {
            continue;
        };
        let referenced = eidos_file_core::schema_ops::view_query_uses_field(&filter, &field.id)
            || predicate
                .search
                .as_ref()
                .is_some_and(|s| s.fields.contains(&field.id));
        if referenced {
            if let Some(element) = schema.list_element(field) {
                list_elements.insert(field.id.clone(), element);
            }
            let expr = schema.value_expression(table, field, fields, uses_today)?;
            expressions.insert(
                field.id.clone(),
                if external_datetime {
                    format!("eidos_external_instant({expr})")
                } else {
                    expr
                },
            );
            field.field_type = schema.logical_type(field)?;
        }
    }
    eidos_file_core::query::compile_derived_predicates(
        conn,
        &typed,
        &predicate,
        &expressions,
        &list_elements,
    )
    .map_err(RuntimeErrorPayload::from_core)
}

pub(crate) const MAX_SQLITE_BIND_PARAMS: usize = 20_000;

/// Returns the effective maximum number of bind parameters supported by `conn`,
/// bounded by `SQLITE_LIMIT_VARIABLE_NUMBER` and `MAX_SQLITE_BIND_PARAMS`.
pub(crate) fn sqlite_max_bind_params(conn: &Connection) -> usize {
    conn.limit(rusqlite::limits::Limit::SQLITE_LIMIT_VARIABLE_NUMBER)
        .ok()
        .and_then(|n| usize::try_from(n).ok())
        .filter(|&n| n > 0)
        .map(|n| n.min(MAX_SQLITE_BIND_PARAMS))
        .unwrap_or(999)
}

/// Returns the maximum number of `IN (...)` parameters that fit in a single
/// statement on `conn`, reserving `reserved_params` slots for other bound params.
pub(crate) fn sqlite_in_chunk_size(conn: &Connection, reserved_params: usize) -> usize {
    sqlite_max_bind_params(conn)
        .saturating_sub(reserved_params)
        .max(1)
}

/// Builds a null-safe SQL predicate restricting rows to a chunk of selected group keys.
///
/// Uses SQLite's indexed `IN (...)` / row-value `IN (VALUES ...)` for non-null keys
/// and null-safe `IS NULL` / `IS ?` matching for keys containing `NULL`.
/// Appends bound parameters to `params` in left-to-right placeholder order.
pub(crate) fn build_selected_groups_predicate(
    group_exprs: &[String],
    group_keys: &[Vec<SqlValue>],
    params: &mut Vec<SqlValue>,
) -> String {
    if group_keys.is_empty() {
        return "0".to_string();
    }

    if group_exprs.len() == 1 {
        let expr = &group_exprs[0];
        let mut has_null = false;
        let mut non_nulls = Vec::with_capacity(group_keys.len());
        for raw_key in group_keys {
            if matches!(raw_key[0], SqlValue::Null) {
                has_null = true;
            } else {
                non_nulls.push(&raw_key[0]);
            }
        }
        let mut clauses = Vec::with_capacity(2);
        if has_null {
            clauses.push(format!("({expr}) IS NULL"));
        }
        if !non_nulls.is_empty() {
            let ph = vec!["?"; non_nulls.len()].join(", ");
            for v in non_nulls {
                params.push(v.clone());
            }
            clauses.push(format!("({expr}) IN ({ph})"));
        }
        return if clauses.len() == 1 {
            clauses.pop().unwrap()
        } else {
            format!("({})", clauses.join(" OR "))
        };
    }

    let mut non_null_tuples = Vec::new();
    let mut null_tuples = Vec::new();
    for raw_key in group_keys {
        if raw_key.iter().any(|v| matches!(v, SqlValue::Null)) {
            null_tuples.push(raw_key);
        } else {
            non_null_tuples.push(raw_key);
        }
    }

    let mut clauses = Vec::new();
    if !non_null_tuples.is_empty() {
        let lhs = group_exprs
            .iter()
            .map(|e| format!("({e})"))
            .collect::<Vec<_>>()
            .join(", ");
        let tuple_ph = format!("({})", vec!["?"; group_exprs.len()].join(", "));
        let mut value_tuples = Vec::with_capacity(non_null_tuples.len());
        for raw_key in non_null_tuples {
            for v in raw_key {
                params.push(v.clone());
            }
            value_tuples.push(tuple_ph.clone());
        }
        clauses.push(format!("({lhs}) IN (VALUES {})", value_tuples.join(", ")));
    }
    for raw_key in null_tuples {
        let cond = group_exprs
            .iter()
            .zip(raw_key.iter())
            .map(|(expr, v)| {
                if matches!(v, SqlValue::Null) {
                    format!("({expr}) IS NULL")
                } else {
                    params.push(v.clone());
                    format!("({expr}) IS ?")
                }
            })
            .collect::<Vec<_>>()
            .join(" AND ");
        clauses.push(format!("({cond})"));
    }

    if clauses.len() == 1 {
        clauses.pop().unwrap()
    } else {
        format!("({})", clauses.join(" OR "))
    }
}

pub(crate) fn combine_where_clauses(base_where_sql: &str, extra_predicate: &str) -> String {
    let trimmed = base_where_sql.trim();
    if let Some(cond) = trimmed.strip_prefix("WHERE ") {
        format!(" WHERE ({cond}) AND ({extra_predicate})")
    } else if trimmed.is_empty() {
        format!(" WHERE {extra_predicate}")
    } else {
        format!(" {trimmed} AND ({extra_predicate})")
    }
}

pub(crate) fn resolve_group_index(
    group_index_by_boundary: &HashMap<&[crate::cursor::BoundaryValue], usize>,
    boundaries: &[Vec<crate::cursor::BoundaryValue>],
    row_key: &[crate::cursor::BoundaryValue],
) -> Option<usize> {
    if let Some(&idx) = group_index_by_boundary.get(row_key) {
        return Some(idx);
    }
    // Fallback for SQLite numeric affinity equivalence (e.g., Integer(1) vs Real(1.0), -0.0 vs 0.0).
    boundaries.iter().position(|b| {
        b.len() == row_key.len()
            && b.iter().zip(row_key.iter()).all(|(a, c)| {
                use crate::cursor::BoundaryValue;
                match (a, c) {
                    (BoundaryValue::Integer(x), BoundaryValue::Real(y)) => {
                        (*x as f64) == f64::from_bits(*y)
                    }
                    (BoundaryValue::Real(x), BoundaryValue::Integer(y)) => {
                        f64::from_bits(*x) == (*y as f64)
                    }
                    (BoundaryValue::Real(x), BoundaryValue::Real(y)) => {
                        f64::from_bits(*x) == f64::from_bits(*y)
                    }
                    _ => a == c,
                }
            })
    })
}

enum AggregateSlot {
    CountAll {
        key: String,
        col_idx: usize,
    },
    Count {
        key: String,
        col_idx: usize,
    },
    DistinctCount {
        key: String,
        col_idx: usize,
    },
    Sum {
        key: String,
        field: FieldMeta,
        col_idx: usize,
    },
    Average {
        key: String,
        col_idx: usize,
    },
    Min {
        key: String,
        field: FieldMeta,
        col_idx: usize,
    },
    Max {
        key: String,
        field: FieldMeta,
        col_idx: usize,
    },
    Stats {
        key: String,
        field: FieldMeta,
        start_col: usize,
    },
    DistinctValues {
        key: String,
        field: FieldMeta,
        expr: String,
        limit: usize,
        uses_today: bool,
    },
}

pub(crate) type DistinctValuesMap = HashMap<usize, (Vec<JsonValue>, bool)>;

pub(crate) struct CompiledAggregates {
    pub(crate) scalar_exprs: Vec<String>,
    slots: Vec<AggregateSlot>,
    pub(crate) has_distinct_values: bool,
}

impl CompiledAggregates {
    pub(crate) fn compile(
        table: &TableMeta,
        fields: &[FieldMeta],
        schema: &crate::service::CachedSchema,
        items: &[AggregateItem],
        uses_today: &mut bool,
    ) -> RuntimeResult<Self> {
        let mut typed = fields.to_vec();
        for field in &mut typed {
            field.field_type = schema.logical_type(field)?;
        }
        let field_by_id: HashMap<&str, &FieldMeta> =
            typed.iter().map(|f| (f.id.as_str(), f)).collect();

        let mut scalar_exprs: Vec<String> = Vec::new();
        let mut slots: Vec<AggregateSlot> = Vec::with_capacity(items.len());
        let mut has_distinct_values = false;

        for item in items {
            match item {
                AggregateItem::CountAll { key } => {
                    let col_idx = scalar_exprs.len();
                    scalar_exprs.push("COUNT(*)".into());
                    slots.push(AggregateSlot::CountAll {
                        key: key.clone(),
                        col_idx,
                    });
                }
                AggregateItem::Count { key, field_id } => {
                    let field = *field_by_id.get(field_id.as_str()).ok_or_else(|| {
                        RuntimeErrorPayload::new("not-found", format!("Field {field_id}"))
                    })?;
                    let expr = schema.value_expression(table, field, fields, uses_today)?;
                    let col_idx = scalar_exprs.len();
                    scalar_exprs.push(format!("COUNT({expr})"));
                    slots.push(AggregateSlot::Count {
                        key: key.clone(),
                        col_idx,
                    });
                }
                AggregateItem::DistinctCount { key, field_id } => {
                    let field = *field_by_id.get(field_id.as_str()).ok_or_else(|| {
                        RuntimeErrorPayload::new("not-found", format!("Field {field_id}"))
                    })?;
                    let expr = schema.value_expression(table, field, fields, uses_today)?;
                    let col_idx = scalar_exprs.len();
                    scalar_exprs.push(format!("COUNT(DISTINCT {expr})"));
                    slots.push(AggregateSlot::DistinctCount {
                        key: key.clone(),
                        col_idx,
                    });
                }
                AggregateItem::Sum { key, field_id } => {
                    let field = *field_by_id.get(field_id.as_str()).ok_or_else(|| {
                        RuntimeErrorPayload::new("not-found", format!("Field {field_id}"))
                    })?;
                    let expr = schema.value_expression(table, field, fields, uses_today)?;
                    let col_idx = scalar_exprs.len();
                    scalar_exprs.push(format!("SUM({expr})"));
                    slots.push(AggregateSlot::Sum {
                        key: key.clone(),
                        field: field.clone(),
                        col_idx,
                    });
                }
                AggregateItem::Average { key, field_id } => {
                    let field = *field_by_id.get(field_id.as_str()).ok_or_else(|| {
                        RuntimeErrorPayload::new("not-found", format!("Field {field_id}"))
                    })?;
                    let expr = schema.value_expression(table, field, fields, uses_today)?;
                    let col_idx = scalar_exprs.len();
                    scalar_exprs.push(format!("AVG({expr})"));
                    slots.push(AggregateSlot::Average {
                        key: key.clone(),
                        col_idx,
                    });
                }
                AggregateItem::Min { key, field_id } => {
                    let field = *field_by_id.get(field_id.as_str()).ok_or_else(|| {
                        RuntimeErrorPayload::new("not-found", format!("Field {field_id}"))
                    })?;
                    let expr = schema.value_expression(table, field, fields, uses_today)?;
                    let col_idx = scalar_exprs.len();
                    scalar_exprs.push(format!("MIN({expr})"));
                    slots.push(AggregateSlot::Min {
                        key: key.clone(),
                        field: field.clone(),
                        col_idx,
                    });
                }
                AggregateItem::Max { key, field_id } => {
                    let field = *field_by_id.get(field_id.as_str()).ok_or_else(|| {
                        RuntimeErrorPayload::new("not-found", format!("Field {field_id}"))
                    })?;
                    let expr = schema.value_expression(table, field, fields, uses_today)?;
                    let col_idx = scalar_exprs.len();
                    scalar_exprs.push(format!("MAX({expr})"));
                    slots.push(AggregateSlot::Max {
                        key: key.clone(),
                        field: field.clone(),
                        col_idx,
                    });
                }
                AggregateItem::Statistics { key, field_id } => {
                    let field = *field_by_id.get(field_id.as_str()).ok_or_else(|| {
                        RuntimeErrorPayload::new("not-found", format!("Field {field_id}"))
                    })?;
                    let expr = schema.value_expression(table, field, fields, uses_today)?;
                    let start_col = scalar_exprs.len();
                    scalar_exprs.push("COUNT(*)".into());
                    scalar_exprs.push(format!("COUNT({expr})"));
                    scalar_exprs.push(format!("COUNT(DISTINCT {expr})"));
                    scalar_exprs.push(format!("MIN({expr})"));
                    scalar_exprs.push(format!("MAX({expr})"));
                    if matches!(field.field_type, FieldType::Integer | FieldType::Number) {
                        scalar_exprs.push(format!("SUM({expr})"));
                        scalar_exprs.push(format!("AVG({expr})"));
                    } else {
                        scalar_exprs.push("NULL".into());
                        scalar_exprs.push("NULL".into());
                    }
                    slots.push(AggregateSlot::Stats {
                        key: key.clone(),
                        field: field.clone(),
                        start_col,
                    });
                }
                AggregateItem::DistinctValues {
                    key,
                    field_id,
                    limit,
                } => {
                    let field = *field_by_id.get(field_id.as_str()).ok_or_else(|| {
                        RuntimeErrorPayload::new("not-found", format!("Field {field_id}"))
                    })?;
                    let mut slot_uses_today = false;
                    let expr =
                        schema.value_expression(table, field, fields, &mut slot_uses_today)?;
                    has_distinct_values = true;
                    slots.push(AggregateSlot::DistinctValues {
                        key: key.clone(),
                        field: field.clone(),
                        expr,
                        limit: *limit,
                        uses_today: slot_uses_today,
                    });
                }
            }
        }

        Ok(Self {
            scalar_exprs,
            slots,
            has_distinct_values,
        })
    }

    pub(crate) fn any_distinct_uses_today(&self) -> bool {
        self.slots.iter().any(|slot| {
            matches!(
                slot,
                AggregateSlot::DistinctValues {
                    uses_today: true,
                    ..
                }
            )
        })
    }

    pub(crate) fn decode_row(
        &self,
        scalar_values: &[SqlValue],
        distinct_results: Option<&DistinctValuesMap>,
    ) -> Vec<AggregateResult> {
        let mut results = Vec::with_capacity(self.slots.len());
        for (slot_idx, slot) in self.slots.iter().enumerate() {
            match slot {
                AggregateSlot::CountAll { key, col_idx }
                | AggregateSlot::Count { key, col_idx }
                | AggregateSlot::DistinctCount { key, col_idx } => {
                    let n = match &scalar_values[*col_idx] {
                        SqlValue::Integer(i) => *i,
                        _ => 0,
                    };
                    results.push(AggregateResult::Value {
                        key: key.clone(),
                        value: JsonValue::String(n.to_string()),
                    });
                }
                AggregateSlot::Sum {
                    key,
                    field,
                    col_idx,
                } => {
                    let v = match &scalar_values[*col_idx] {
                        SqlValue::Null => JsonValue::Null,
                        SqlValue::Integer(i) => {
                            if field.field_type == FieldType::Integer {
                                JsonValue::String(i.to_string())
                            } else {
                                serde_json::json!(*i as f64)
                            }
                        }
                        SqlValue::Real(f) => serde_json::json!(if *f == 0.0 { 0.0 } else { *f }),
                        other => sql_value_to_logical(other.clone(), field),
                    };
                    results.push(AggregateResult::Value {
                        key: key.clone(),
                        value: v,
                    });
                }
                AggregateSlot::Average { key, col_idx } => {
                    let v = match &scalar_values[*col_idx] {
                        SqlValue::Null => JsonValue::Null,
                        SqlValue::Real(f) => serde_json::json!(if *f == 0.0 { 0.0 } else { *f }),
                        SqlValue::Integer(i) => serde_json::json!(*i as f64),
                        _ => JsonValue::Null,
                    };
                    results.push(AggregateResult::Value {
                        key: key.clone(),
                        value: v,
                    });
                }
                AggregateSlot::Min {
                    key,
                    field,
                    col_idx,
                }
                | AggregateSlot::Max {
                    key,
                    field,
                    col_idx,
                } => {
                    results.push(AggregateResult::Value {
                        key: key.clone(),
                        value: sql_value_to_logical(scalar_values[*col_idx].clone(), field),
                    });
                }
                AggregateSlot::Stats {
                    key,
                    field,
                    start_col,
                } => {
                    let total = match &scalar_values[*start_col] {
                        SqlValue::Integer(i) => *i,
                        _ => 0,
                    };
                    let non_null = match &scalar_values[*start_col + 1] {
                        SqlValue::Integer(i) => *i,
                        _ => 0,
                    };
                    let distinct = match &scalar_values[*start_col + 2] {
                        SqlValue::Integer(i) => *i,
                        _ => 0,
                    };
                    let min = Some(sql_value_to_logical(
                        scalar_values[*start_col + 3].clone(),
                        field,
                    ));
                    let max = Some(sql_value_to_logical(
                        scalar_values[*start_col + 4].clone(),
                        field,
                    ));
                    let is_num = matches!(field.field_type, FieldType::Integer | FieldType::Number);
                    let sum = if is_num {
                        Some(sql_value_to_logical(
                            scalar_values[*start_col + 5].clone(),
                            field,
                        ))
                    } else {
                        None
                    };
                    let average = if is_num {
                        let avg = match &scalar_values[*start_col + 6] {
                            SqlValue::Real(f) => Some(*f),
                            SqlValue::Integer(i) => Some(*i as f64),
                            _ => None,
                        };
                        Some(avg)
                    } else {
                        None
                    };
                    results.push(AggregateResult::Statistics {
                        key: key.clone(),
                        statistics: ColumnStatistics {
                            rows: total.to_string(),
                            nulls: (total - non_null).to_string(),
                            distinct: distinct.to_string(),
                            min,
                            max,
                            sum,
                            average,
                        },
                    });
                }
                AggregateSlot::DistinctValues { key, .. } => {
                    let (values, truncated) = distinct_results
                        .and_then(|m| m.get(&slot_idx))
                        .cloned()
                        .unwrap_or_default();
                    results.push(AggregateResult::DistinctValues {
                        key: key.clone(),
                        values,
                        truncated,
                    });
                }
            }
        }
        results
    }

    #[allow(clippy::too_many_arguments)]
    pub(crate) fn execute_distinct_values_for_groups(
        &self,
        conn: &Connection,
        table_sql: &str,
        base_where_sql: &str,
        base_params: &[SqlValue],
        group_exprs: &[String],
        group_keys: &[Vec<SqlValue>],
        boundaries: &[Vec<crate::cursor::BoundaryValue>],
        base_uses_today: bool,
        today_date: Option<&str>,
    ) -> RuntimeResult<Vec<DistinctValuesMap>> {
        let mut per_group: Vec<DistinctValuesMap> = vec![HashMap::new(); group_keys.len()];
        if !self.has_distinct_values || group_keys.is_empty() {
            return Ok(per_group);
        }

        let group_index_by_boundary: HashMap<&[crate::cursor::BoundaryValue], usize> = boundaries
            .iter()
            .enumerate()
            .map(|(i, b)| (b.as_slice(), i))
            .collect();

        let key_width = group_exprs.len().max(1);
        let max_groups_per_chunk = sqlite_max_bind_params(conn)
            .saturating_sub(
                base_params.len() + usize::from(base_uses_today || self.any_distinct_uses_today()),
            )
            .checked_div(key_width)
            .unwrap_or(1)
            .max(1);

        let group_select_aliases: Vec<String> = group_exprs
            .iter()
            .enumerate()
            .map(|(i, expr)| format!("({expr}) AS \"__eidos_g{i}\""))
            .collect();
        let group_alias_names: Vec<String> = (0..group_exprs.len())
            .map(|i| format!("\"__eidos_g{i}\""))
            .collect();
        let mut outer_order_terms: Vec<String> = group_alias_names
            .iter()
            .map(|name| format!("{name} ASC"))
            .collect();
        outer_order_terms.push("\"__eidos_rn\" ASC".into());
        let group_select_sql = group_select_aliases.join(", ");
        let group_alias_sql = group_alias_names.join(", ");
        let outer_order_sql = outer_order_terms.join(", ");

        for (slot_idx, slot) in self.slots.iter().enumerate() {
            let AggregateSlot::DistinctValues {
                field,
                expr,
                limit,
                uses_today,
                ..
            } = slot
            else {
                continue;
            };
            let need_today = base_uses_today || *uses_today;
            let fetch_limit = limit.saturating_add(1);
            let mut raw_per_group: Vec<Vec<JsonValue>> = vec![Vec::new(); group_keys.len()];

            for chunk in group_keys.chunks(max_groups_per_chunk) {
                let mut params = Vec::new();
                let mut ctes = Vec::new();
                if need_today {
                    let day = today_date.unwrap_or("1970-01-01");
                    params.push(SqlValue::Text(day.to_string()));
                    ctes.push(FORMULA_CALENDAR_CTE.to_string());
                }
                params.extend(base_params.iter().cloned());
                let group_pred = build_selected_groups_predicate(group_exprs, chunk, &mut params);
                let where_sql = combine_where_clauses(base_where_sql, &group_pred);

                ctes.push(format!(
                    "\"__eidos_distinct\" AS (SELECT DISTINCT {group_select_sql}, ({expr}) AS \"__eidos_dv\" FROM {table_sql}{where_sql})"
                ));
                ctes.push(format!(
                    "\"__eidos_ranked\" AS (SELECT {group_alias_sql}, \"__eidos_dv\", ROW_NUMBER() OVER (PARTITION BY {group_alias_sql} ORDER BY \"__eidos_dv\" ASC) AS \"__eidos_rn\" FROM \"__eidos_distinct\")"
                ));

                let sql = format!(
                    "WITH {} SELECT {group_alias_sql}, \"__eidos_dv\" FROM \"__eidos_ranked\" WHERE \"__eidos_rn\" <= {fetch_limit} ORDER BY {outer_order_sql}",
                    ctes.join(", ")
                );
                let mut stmt = conn
                    .prepare(&sql)
                    .map_err(|e| RuntimeErrorPayload::new("adapter-error", e.to_string()))?;
                let mut rows = stmt
                    .query(params_from_iter(params.iter()))
                    .map_err(|e| RuntimeErrorPayload::new("adapter-error", e.to_string()))?;
                let mut row_key_buf = Vec::with_capacity(group_exprs.len());
                while let Some(r) = rows
                    .next()
                    .map_err(|e| RuntimeErrorPayload::new("adapter-error", e.to_string()))?
                {
                    row_key_buf.clear();
                    for i in 0..group_exprs.len() {
                        let kv = r.get::<_, SqlValue>(i).map_err(|e| {
                            RuntimeErrorPayload::new("adapter-error", e.to_string())
                        })?;
                        row_key_buf.push(crate::cursor::BoundaryValue::from(kv));
                    }
                    let Some(gidx) =
                        resolve_group_index(&group_index_by_boundary, boundaries, &row_key_buf)
                    else {
                        continue;
                    };
                    let v = r
                        .get::<_, SqlValue>(group_exprs.len())
                        .map_err(|e| RuntimeErrorPayload::new("adapter-error", e.to_string()))?;
                    if !matches!(v, SqlValue::Null)
                        && let Some(vals) = raw_per_group.get_mut(gidx)
                    {
                        vals.push(sql_value_to_logical(v, field));
                    }
                }
            }

            for (gidx, mut vals) in raw_per_group.into_iter().enumerate() {
                let truncated = vals.len() > *limit;
                vals.truncate(*limit);
                per_group[gidx].insert(slot_idx, (vals, truncated));
            }
        }

        Ok(per_group)
    }
}

#[allow(clippy::too_many_arguments)]
pub(crate) fn execute_aggregate(
    conn: &Connection,
    file_id: &str,
    revision: &str,
    table: &TableMeta,
    fields: &[FieldMeta],
    schema: &crate::service::CachedSchema,
    query: Option<&RowQuery>,
    items: &[AggregateItem],
    today_date: Option<&str>,
) -> RuntimeResult<AggregateResponse> {
    let table_sql =
        quote_identifier(&table.physical_name).map_err(RuntimeErrorPayload::from_core)?;

    let mut uses_today = false;
    let (where_clause, base_params) = if let Some(q) = query {
        let compiled = compile_predicates(conn, table, fields, schema, q, &mut uses_today)?;
        (compiled.where_sql, compiled.params)
    } else {
        (String::new(), Vec::new())
    };
    let where_sql = if where_clause.is_empty() {
        String::new()
    } else {
        format!(" {where_clause}")
    };

    let compiled = CompiledAggregates::compile(table, fields, schema, items, &mut uses_today)?;
    uses_today |= compiled.any_distinct_uses_today();

    let mut params = Vec::new();
    let cte = if uses_today {
        let day = today_date.unwrap_or("1970-01-01");
        params.push(SqlValue::Text(day.to_string()));
        format!("WITH {FORMULA_CALENDAR_CTE} ")
    } else {
        String::new()
    };
    params.extend(base_params);

    let scalar_values: Vec<SqlValue> = if !compiled.scalar_exprs.is_empty() {
        let sql = format!(
            "{cte}SELECT {} FROM {table_sql}{where_sql}",
            compiled.scalar_exprs.join(", ")
        );
        let mut stmt = conn
            .prepare(&sql)
            .map_err(|e| RuntimeErrorPayload::new("adapter-error", e.to_string()))?;
        let count = compiled.scalar_exprs.len();
        stmt.query_row(params_from_iter(params.iter()), |row| {
            let mut vals = Vec::with_capacity(count);
            for i in 0..count {
                vals.push(row.get::<_, SqlValue>(i)?);
            }
            Ok(vals)
        })
        .map_err(|e| RuntimeErrorPayload::new("adapter-error", e.to_string()))?
    } else {
        Vec::new()
    };

    let mut distinct_results: HashMap<usize, (Vec<JsonValue>, bool)> = HashMap::new();
    for (slot_idx, slot) in compiled.slots.iter().enumerate() {
        if let AggregateSlot::DistinctValues {
            field, expr, limit, ..
        } = slot
        {
            let sql = format!(
                "{cte}SELECT DISTINCT {expr} FROM {table_sql}{where_sql} ORDER BY {expr} ASC LIMIT {}",
                limit.saturating_add(1)
            );
            let mut stmt = conn
                .prepare(&sql)
                .map_err(|e| RuntimeErrorPayload::new("adapter-error", e.to_string()))?;
            let mut rows = stmt
                .query(params_from_iter(params.iter()))
                .map_err(|e| RuntimeErrorPayload::new("adapter-error", e.to_string()))?;
            let mut vals = Vec::new();
            while let Some(r) = rows
                .next()
                .map_err(|e| RuntimeErrorPayload::new("adapter-error", e.to_string()))?
            {
                let v = r
                    .get::<_, SqlValue>(0)
                    .map_err(|e| RuntimeErrorPayload::new("adapter-error", e.to_string()))?;
                if !matches!(v, SqlValue::Null) {
                    vals.push(sql_value_to_logical(v, field));
                }
            }
            let truncated = vals.len() > *limit;
            vals.truncate(*limit);
            distinct_results.insert(slot_idx, (vals, truncated));
        }
    }

    let results = compiled.decode_row(&scalar_values, Some(&distinct_results));

    Ok(AggregateResponse {
        reference_instant: None,
        file_id: file_id.to_string(),
        table_id: table.id.clone(),
        revision: revision.to_string(),
        results,
    })
}
