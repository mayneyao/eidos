//! N-API surface behind Lite's merge preview and schema normalization
//! rename step (`apps/eidos-lite-desktop/src/runtime/lite-merge-native.ts`).
//!
//! `readMergeTablePreview` opens one exported immutable input through the
//! existing Rust service read-only and returns the same bounded document
//! the former JS preview built (16 tables / 64 fields / 6 sample rows);
//! cell formatting stays in TypeScript. `renameLiteMergeFields` only
//! forwards trusted rename operations to
//! `eidos_file_runtime::lite_merge::rename_lite_merge_fields`, which runs
//! the core `rename-field` leaf at the shared schema instant inside the
//! rename transaction itself (validation + revision included).

use std::path::Path;

use eidos_file_runtime::{QueryRowsRequest, RuntimeErrorPayload, RustRuntimeService};
use napi::bindgen_prelude::*;
use napi_derive::napi;
use serde_json::{Map, Value as JsonValue};

use crate::to_napi_err;

const MAX_TABLES: usize = 16;
const MAX_FIELDS: usize = 64;
const PREVIEW_ROWS_QUERY_LIMIT: usize = 7;
const PREVIEW_ROWS: usize = 6;

fn invalid(message: String) -> Error {
    to_napi_err(RuntimeErrorPayload::new("invalid-request", message))
}

fn adapter(message: String) -> Error {
    to_napi_err(RuntimeErrorPayload::new("adapter-error", message))
}

struct PreviewTableRow {
    id: String,
    name: String,
    physical_name: String,
}

struct PreviewFieldRow {
    id: String,
    name: String,
    field_type: String,
}

fn load_preview_tables(svc: &RustRuntimeService) -> Result<Vec<PreviewTableRow>> {
    let conn = svc.connection();
    let mut stmt = conn
        .prepare("SELECT id,name,physical_name FROM eidos__tables ORDER BY position,id")
        .map_err(|e| adapter(e.to_string()))?;
    let rows = stmt
        .query_map([], |row| {
            Ok(PreviewTableRow {
                id: row.get(0)?,
                name: row.get(1)?,
                physical_name: row.get(2)?,
            })
        })
        .map_err(|e| adapter(e.to_string()))?;
    let mut tables = Vec::new();
    for row in rows {
        tables.push(row.map_err(|e| adapter(e.to_string()))?);
    }
    Ok(tables)
}

fn load_preview_fields(
    svc: &RustRuntimeService,
    table_id: &str,
) -> Result<(Vec<PreviewFieldRow>, bool)> {
    let conn = svc.connection();
    let mut stmt = conn
        .prepare(
            "SELECT id,name,type FROM eidos__fields \
             WHERE table_id=? AND (system_role IS NULL OR system_role='') \
             ORDER BY position,id",
        )
        .map_err(|e| adapter(e.to_string()))?;
    let rows = stmt
        .query_map([table_id], |row| {
            Ok(PreviewFieldRow {
                id: row.get(0)?,
                name: row.get(1)?,
                field_type: row.get(2)?,
            })
        })
        .map_err(|e| adapter(e.to_string()))?;
    let mut fields = Vec::new();
    for row in rows {
        fields.push(row.map_err(|e| adapter(e.to_string()))?);
    }
    let has_more = fields.len() > MAX_FIELDS;
    fields.truncate(MAX_FIELDS);
    Ok((fields, has_more))
}

#[napi]
pub fn read_merge_table_preview(file_path: String, table_names_json: String) -> Result<String> {
    if !Path::new(&file_path).is_absolute() {
        return Err(invalid("Merge preview path must be absolute".to_string()));
    }
    let table_names: Vec<String> = serde_json::from_str(&table_names_json)
        .map_err(|e| invalid(format!("Invalid merge preview tables: {e}")))?;
    let mut svc = RustRuntimeService::open(Path::new(&file_path), true).map_err(to_napi_err)?;
    let result = (|| -> Result<Vec<JsonValue>> {
        let mut previews = Vec::new();
        for table in load_preview_tables(&svc)?
            .into_iter()
            .filter(|table| {
                table_names.is_empty()
                    || table_names.iter().any(|name| {
                        name == &table.id || name == &table.name || name == &table.physical_name
                    })
            })
            .take(MAX_TABLES)
        {
            let (fields, has_more_fields) = load_preview_fields(&svc, &table.id)?;
            let field_ids: Vec<String> = fields.iter().map(|f| f.id.clone()).collect();
            let request: QueryRowsRequest = serde_json::from_value(serde_json::json!({
                "tableId": table.id,
                "query": {},
                "projection": { "fields": field_ids },
                "limit": PREVIEW_ROWS_QUERY_LIMIT,
            }))
            .map_err(|e| invalid(format!("Invalid merge preview query: {e}")))?;
            let page = svc.query_rows(&request).map_err(to_napi_err)?;
            let has_more_rows = page.rows.len() > PREVIEW_ROWS;
            let mut rows = Vec::new();
            for row in page.rows.into_iter().take(PREVIEW_ROWS) {
                let mut values = Map::new();
                for (index, column) in page.columns.iter().enumerate() {
                    if let Some(value) = row.values.get(index) {
                        values.insert(column.field_id.clone(), value.clone());
                    }
                }
                rows.push(serde_json::json!({ "id": row.id, "values": values }));
            }
            previews.push(serde_json::json!({
                "id": table.id,
                "name": table.name,
                "fields": fields
                    .iter()
                    .map(|f| serde_json::json!({
                        "id": f.id,
                        "name": f.name,
                        "type": f.field_type,
                    }))
                    .collect::<Vec<_>>(),
                "rows": rows,
                "hasMoreRows": has_more_rows,
                "hasMoreFields": has_more_fields,
            }));
        }
        Ok(previews)
    })();
    let _ = svc.close();
    let previews = result?;
    serde_json::to_string(&previews)
        .map_err(|e| to_napi_err(RuntimeErrorPayload::new("internal", e.to_string())))
}

struct RenameOperation {
    table_id: String,
    field_id: String,
    name: String,
}

fn parse_renames(request_json: &str) -> Result<(String, Vec<RenameOperation>)> {
    let request: JsonValue = serde_json::from_str(request_json)
        .map_err(|e| invalid(format!("Invalid Lite merge renames: {e}")))?;
    let instant = request
        .get("instant")
        .and_then(JsonValue::as_str)
        .filter(|instant| !instant.is_empty())
        .ok_or_else(|| invalid("Lite merge rename instant is required".to_string()))?
        .to_string();
    let operations = request
        .get("operations")
        .and_then(JsonValue::as_array)
        .ok_or_else(|| invalid("Lite merge rename operations are required".to_string()))?
        .iter()
        .map(|operation| {
            let text = |key: &str| {
                operation
                    .get(key)
                    .and_then(JsonValue::as_str)
                    .filter(|value| !value.is_empty())
                    .map(str::to_owned)
                    .ok_or_else(|| invalid(format!("Lite merge rename {key} is required")))
            };
            Ok(RenameOperation {
                table_id: text("tableId")?,
                field_id: text("fieldId")?,
                name: text("name")?,
            })
        })
        .collect::<Result<Vec<_>>>()?;
    Ok((instant, operations))
}

#[napi]
pub fn rename_lite_merge_fields(file_path: String, renames_json: String) -> Result<()> {
    if !Path::new(&file_path).is_absolute() {
        return Err(invalid(
            "Lite merge rename path must be absolute".to_string(),
        ));
    }
    let (instant, operations) = parse_renames(&renames_json)?;
    if operations.is_empty() {
        return Ok(());
    }
    let mut svc = RustRuntimeService::open(Path::new(&file_path), false).map_err(to_napi_err)?;
    let operations = operations
        .into_iter()
        .map(
            |operation| eidos_file_runtime::lite_merge::LiteMergeRenameOperation {
                table_id: operation.table_id,
                field_id: operation.field_id,
                name: operation.name,
            },
        )
        .collect::<Vec<_>>();
    let result = eidos_file_runtime::lite_merge::rename_lite_merge_fields(
        svc.connection_mut(),
        &instant,
        &operations,
    )
    .map_err(to_napi_err);
    let _ = svc.close();
    result
}
