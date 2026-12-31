//! Lite streaming CSV import transaction.
//!
//! `begin` opens a dedicated writable Runtime service for the target file,
//! structurally validates it, starts one `BEGIN IMMEDIATE` transaction, and
//! creates the destination Table (plus its default Grid View) inside that
//! transaction via the canonical core schema operation. Callers then stream
//! converted rows through repeated `append` batches; neither the whole file
//! nor a transaction per row/batch is ever materialised. `commit` runs the
//! foreign-key check, increments the File revision exactly once, and commits;
//! `rollback` (or dropping the handle) abandons the transaction, leaving the
//! file byte-identical to its pre-import state.
//!
//! Row values arrive already converted by the caller's CSV planner
//! (`EidosFileRow`, keyed by plan `columnName`): `null` blanks, numbers,
//! strings, `0`/`1`/boolean checkboxes and — for `integer` — a
//! `{"$int64": "<decimal>"}` marker for JS `BigInt` values that JSON cannot
//! represent. Every value still passes through the canonical core
//! `coerce_value` before binding, so type/nullability rules are enforced by
//! the same code as native row mutations.

use std::collections::HashMap;
use std::path::Path;

use eidos_file_core::ddl;
use eidos_file_core::id::generate_uuidv7;
use eidos_file_core::jcs;
use eidos_file_core::model::{FieldMeta, FieldType, load_fields};
use eidos_file_core::naming::quote_identifier;
use eidos_file_core::schema_ops::{NewField, SchemaLeafChange, apply_runtime_schema_leaf};
use eidos_file_core::time::now_instant;
use eidos_file_core::validate::ValidationLevel;
use eidos_file_core::values::coerce_value;
use rusqlite::params_from_iter;
use rusqlite::types::Value as SqlValue;
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value as JsonValue, json};

use crate::contract::{RuntimeErrorPayload, RuntimeResult};
use crate::service::RustRuntimeService;

/// One resolved virtual-table extension for a module declared in the
/// target file (`eidos__features` row `vtab:<module>`). Resolution itself
/// (packaged resource paths, capability probes) stays with the Lite host,
/// mirroring the former JS import flow.
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LiteCsvVtabExtension {
    pub module: String,
    pub path: String,
    #[serde(default)]
    pub required: bool,
}

/// One destination column from an `EidosFileCsvImportPlan`.
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LiteCsvColumnPlan {
    #[serde(default)]
    pub source_index: Option<usize>,
    pub name: String,
    #[serde(default)]
    pub column_name: Option<String>,
    #[serde(rename = "type")]
    pub field_type: String,
    #[serde(default)]
    pub settings: Option<JsonValue>,
}

/// The subset of `EidosFileCsvImportPlan` the native import needs. Extra
/// plan members (row counts, samples, issues) are ignored by the caller.
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LiteCsvImportPlan {
    pub table_name: String,
    pub columns: Vec<LiteCsvColumnPlan>,
    /// Host-resolved extensions for the target file's declared `vtab:*`
    /// modules. Absent on the plain plan shape.
    #[serde(default)]
    pub vtab_extensions: Vec<LiteCsvVtabExtension>,
}

/// Wire shape of `EidosFileTableInfo` for the newly created Table.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LiteCsvTableInfo {
    pub id: String,
    pub name: String,
    pub physical_name: String,
    pub raw_table_name: String,
    pub position: Option<i64>,
    pub icon: Option<String>,
    pub description: Option<String>,
    pub content_field_id: Option<String>,
    pub created_at: String,
    pub updated_at: String,
}

fn invalid(message: impl Into<String>) -> RuntimeErrorPayload {
    RuntimeErrorPayload::new("invalid-request", message)
}

fn sql_err(error: rusqlite::Error) -> RuntimeErrorPayload {
    RuntimeErrorPayload::new("adapter-error", error.to_string())
}

fn closed() -> RuntimeErrorPayload {
    RuntimeErrorPayload::new("closed", "Lite CSV import is already finished")
}

/// Load the host-resolved extensions for every `vtab:*` module the target
/// file declares. A required module without a resolved path is rejected
/// before any transaction starts, mirroring the former JS import; an
/// optional module without one is skipped.
fn load_declared_vtab_extensions(
    service: &RustRuntimeService,
    plan: &LiteCsvImportPlan,
) -> RuntimeResult<()> {
    let conn = service.connection();
    let has_features: bool = conn
        .query_row(
            "SELECT EXISTS(SELECT 1 FROM sqlite_master WHERE type='table' AND name='eidos__features')",
            [],
            |row| row.get(0),
        )
        .map_err(sql_err)?;
    if !has_features {
        return Ok(());
    }
    let mut statement = conn
        .prepare("SELECT name, required FROM eidos__features WHERE name LIKE 'vtab:%'")
        .map_err(sql_err)?;
    let rows = statement
        .query_map([], |row| {
            Ok((row.get::<_, String>(0)?, row.get::<_, i64>(1)?))
        })
        .map_err(sql_err)?;
    let declared: Vec<(String, i64)> = rows
        .collect::<std::result::Result<Vec<_>, _>>()
        .map_err(sql_err)?;
    drop(statement);
    for (name, required) in declared {
        let module = name.strip_prefix("vtab:").unwrap_or(&name).to_string();
        match plan
            .vtab_extensions
            .iter()
            .find(|extension| extension.module == module)
        {
            Some(extension) => {
                service
                    .load_extension(Path::new(&extension.path))
                    .map_err(|error| {
                        RuntimeErrorPayload::new(
                            "adapter-error",
                            format!(
                                "Could not load virtual table extension: {module}: {}",
                                error.message
                            ),
                        )
                    })?;
                if module == "fs_meta" {
                    assert_portable_fs_meta(service.connection())?;
                }
            }
            None if required == 1 => {
                return Err(RuntimeErrorPayload::new(
                    "invalid-value",
                    format!("Required virtual table extension is unavailable: {module}"),
                ));
            }
            None => {}
        }
    }
    Ok(())
}

/// Mirror of the TS fs_meta capability assert: the loaded extension must
/// report database-relative storage and expose the capabilities Lite
/// relies on. Older extensions lack these probes and are rejected.
fn assert_portable_fs_meta(conn: &rusqlite::Connection) -> RuntimeResult<()> {
    let too_old = || {
        RuntimeErrorPayload::new(
            "invalid-value",
            "The fs_meta extension is too old. Reinstall Lite with its bundled Hexis 0.8.0 extension.",
        )
    };
    let mode: std::result::Result<String, _> =
        conn.query_row("SELECT fs_meta_root_mode()", [], |row| row.get(0));
    let capabilities: std::result::Result<String, _> =
        conn.query_row("SELECT fs_meta_capabilities()", [], |row| row.get(0));
    let (Ok(mode), Ok(capabilities)) = (mode, capabilities) else {
        return Err(too_old());
    };
    let supported: JsonValue = serde_json::from_str(&capabilities).map_err(|_| too_old())?;
    let names: Vec<&str> = supported
        .as_array()
        .map(|items| items.iter().filter_map(JsonValue::as_str).collect())
        .unwrap_or_default();
    if mode == "database"
        && [
            "storage-keys",
            "metadata-rollback",
            "database-relative-uris",
            "attr-index",
        ]
        .iter()
        .all(|required| names.contains(required))
    {
        Ok(())
    } else {
        Err(too_old())
    }
}

/// An in-flight Lite CSV import holding one open write transaction.
pub struct LiteCsvImport {
    service: Option<RustRuntimeService>,
    table: LiteCsvTableInfo,
    /// User fields of the new Table in position order.
    fields: Vec<FieldMeta>,
    /// Row keys accepted per field position: plan `columnName`, name,
    /// physical name and stable Field ID all resolve to the same field.
    key_to_field: HashMap<String, usize>,
    instant: String,
    row_count: usize,
}

impl LiteCsvImport {
    /// Validate the target file, open the single import transaction and
    /// create the destination Table inside it.
    pub fn begin(target_path: &Path, plan: &LiteCsvImportPlan) -> RuntimeResult<Self> {
        if plan.table_name.trim().is_empty() {
            return Err(invalid("CSV table name cannot be empty"));
        }
        if plan.columns.is_empty() {
            return Err(invalid("CSV columns are required"));
        }
        let label_count = plan
            .columns
            .iter()
            .filter(|column| column.field_type == "record-label")
            .count();
        if label_count != 1 {
            return Err(invalid(
                "CSV import requires exactly one record-label column",
            ));
        }

        let service = RustRuntimeService::open(target_path, false)?;
        load_declared_vtab_extensions(&service, plan)?;
        crate::host_bridge::validate_lite_connection(
            service.connection(),
            ValidationLevel::Structural,
        )?;

        let instant = now_instant();
        let mut import = LiteCsvImport {
            service: Some(service),
            table: LiteCsvTableInfo {
                id: String::new(),
                name: plan.table_name.clone(),
                physical_name: plan.table_name.clone(),
                raw_table_name: plan.table_name.clone(),
                position: None,
                icon: None,
                description: None,
                content_field_id: None,
                created_at: instant.clone(),
                updated_at: instant.clone(),
            },
            fields: Vec::new(),
            key_to_field: HashMap::new(),
            instant: instant.clone(),
            row_count: 0,
        };
        import.begin_transaction(plan, &instant)?;
        Ok(import)
    }

    fn begin_transaction(&mut self, plan: &LiteCsvImportPlan, instant: &str) -> RuntimeResult<()> {
        type Created = (LiteCsvTableInfo, Vec<FieldMeta>, HashMap<String, usize>);
        let result = {
            let service = self.service.as_mut().expect("active import");
            let conn = service.connection_mut();
            conn.execute_batch("BEGIN IMMEDIATE").map_err(sql_err)?;
            let result = (|| -> RuntimeResult<Created> {
                let mut label_client_key = None;
                let mut new_fields = Vec::with_capacity(plan.columns.len());
                for (index, column) in plan.columns.iter().enumerate() {
                    let kind = match column.field_type.as_str() {
                        "record-label" | "text" => FieldType::Text,
                        "number" => FieldType::Number,
                        "integer" => FieldType::Integer,
                        "checkbox" => FieldType::Checkbox,
                        "date" => FieldType::Date,
                        "datetime" => FieldType::Datetime,
                        "url" => FieldType::Url,
                        other => {
                            return Err(invalid(format!("Unsupported CSV column type {other:?}")));
                        }
                    };
                    let client_key = format!("csv-field-{index}");
                    if column.field_type == "record-label" {
                        label_client_key = Some(client_key.clone());
                    }
                    new_fields.push(NewField {
                        client_key,
                        name: column.name.clone(),
                        kind,
                        position: None,
                        nullable: None,
                        settings: column.settings.clone(),
                        definition: None,
                    });
                }
                let (_changed, created) = apply_runtime_schema_leaf(
                    conn,
                    &SchemaLeafChange::CreateTable {
                        client_key: "lite-csv-table".to_string(),
                        name: plan.table_name.clone(),
                        position: None,
                        settings: None,
                        fields: new_fields,
                        label_field_client_key: label_client_key,
                    },
                    instant,
                )
                .map_err(RuntimeErrorPayload::from_core)?;
                let table_id = created
                    .iter()
                    .find(|object| {
                        object.object == eidos_file_core::schema_ops::CreatedObjectKind::Table
                    })
                    .map(|object| object.id.clone())
                    .ok_or_else(|| invalid("create-table returned no Table ID"))?;

                let tables = eidos_file_core::model::load_tables(conn)
                    .map_err(RuntimeErrorPayload::from_core)?;
                let table = tables
                    .into_iter()
                    .find(|table| table.id == table_id)
                    .ok_or_else(|| invalid("created Table was not found"))?;

                let mut fields = load_fields(conn).map_err(RuntimeErrorPayload::from_core)?;
                fields.retain(|field| field.table_id == table_id);
                fields.sort_by_key(|field| field.position);
                let user_fields: Vec<FieldMeta> = fields
                    .iter()
                    .filter(|field| field.system_role.is_none())
                    .cloned()
                    .collect();
                let system_fields: Vec<FieldMeta> = fields
                    .iter()
                    .filter(|field| field.system_role.is_some())
                    .cloned()
                    .collect();

                // Default Grid View, mirroring the JS createTable layout.
                let field_order: Vec<String> = user_fields
                    .iter()
                    .chain(system_fields.iter())
                    .map(|field| field.id.clone())
                    .collect();
                let hidden_fields: Vec<String> = system_fields
                    .iter()
                    .filter(|field| field.id != table.label_field_id)
                    .map(|field| field.id.clone())
                    .collect();
                let layout = jcs::to_jcs(&json!({
                    "cardFields": [],
                    "coverField": null,
                    "fieldOrder": field_order,
                    "fieldWidths": {},
                    "groupField": null,
                    "hiddenFields": hidden_fields,
                }))
                .map_err(RuntimeErrorPayload::from_core)?;
                conn.execute(
                "INSERT INTO eidos__views(id,table_id,name,type,query_json,layout_json,position,created_at,updated_at) VALUES(?,?,'Grid','grid','{}',?,0,?,?)",
                rusqlite::params![generate_uuidv7(), table_id, layout, instant, instant],
            )
            .map_err(sql_err)?;

                let mut key_to_field = HashMap::new();
                for (index, field) in user_fields.iter().enumerate() {
                    key_to_field.insert(field.name.clone(), index);
                    if let Some(physical) = &field.physical_name {
                        key_to_field.insert(physical.clone(), index);
                    }
                    key_to_field.insert(field.id.clone(), index);
                }
                for (index, column) in plan.columns.iter().enumerate() {
                    if let Some(column_name) = &column.column_name {
                        key_to_field.entry(column_name.clone()).or_insert(index);
                    }
                }

                let info = LiteCsvTableInfo {
                    id: table.id.clone(),
                    name: table.name.clone(),
                    physical_name: table.physical_name.clone(),
                    raw_table_name: table.physical_name.clone(),
                    position: Some(table.position),
                    icon: None,
                    description: None,
                    content_field_id: None,
                    created_at: table.created_at.clone(),
                    updated_at: table.updated_at.clone(),
                };
                Ok((info, user_fields, key_to_field))
            })();
            if result.is_err() {
                rollback_conn(conn);
            }
            result
        };
        let (info, fields, key_to_field) = result?;
        self.table = info;
        self.fields = fields;
        self.key_to_field = key_to_field;
        Ok(())
    }

    /// The Table created by `begin`, visible to the caller before commit.
    pub fn table(&self) -> &LiteCsvTableInfo {
        &self.table
    }

    /// Rows appended so far in this import.
    pub fn row_count(&self) -> usize {
        self.row_count
    }

    /// Append one caller-drained batch of converted rows inside the open
    /// transaction. One prepared INSERT is reused for the whole batch.
    pub fn append(&mut self, rows: &[Map<String, JsonValue>]) -> RuntimeResult<usize> {
        if rows.is_empty() {
            return Ok(0);
        }
        if self.service.is_none() {
            return Err(closed());
        }
        // Validate/coerce the whole caller-drained batch before borrowing
        // the connection; batches stay bounded by the caller's batch size.
        let mut batches = Vec::with_capacity(rows.len());
        for row in rows {
            batches.push(self.row_values(row)?);
        }
        let physical_table =
            quote_identifier(&self.table.physical_name).map_err(RuntimeErrorPayload::from_core)?;
        let mut columns = vec![
            quote_identifier("_id").map_err(RuntimeErrorPayload::from_core)?,
            quote_identifier("_created_at").map_err(RuntimeErrorPayload::from_core)?,
            quote_identifier("_updated_at").map_err(RuntimeErrorPayload::from_core)?,
        ];
        for field in &self.fields {
            let physical = field
                .physical_name
                .as_deref()
                .ok_or_else(|| invalid(format!("Field {:?} has no stored column", field.name)))?;
            columns.push(quote_identifier(physical).map_err(RuntimeErrorPayload::from_core)?);
        }
        let placeholders = vec!["?"; columns.len()].join(",");
        let sql = format!(
            "INSERT INTO {physical_table} ({}) VALUES ({placeholders})",
            columns.join(",")
        );
        let service = self.service.as_mut().expect("checked above");
        let conn = service.connection_mut();
        let mut statement = conn.prepare(&sql).map_err(sql_err)?;
        let mut appended = 0;
        for values in batches {
            statement
                .execute(params_from_iter(values.into_iter()))
                .map_err(sql_err)?;
            appended += 1;
        }
        self.row_count += appended;
        Ok(appended)
    }

    fn row_values(&self, row: &Map<String, JsonValue>) -> RuntimeResult<Vec<SqlValue>> {
        for key in row.keys() {
            if key == "_id" || key == "id" || key.ends_with("__display") {
                continue;
            }
            if !self.key_to_field.contains_key(key) {
                return Err(RuntimeErrorPayload::new(
                    "not-found",
                    format!("Eidos File Field not found: {key}"),
                ));
            }
        }
        let row_id = match row.get("_id").or_else(|| row.get("id")) {
            None | Some(JsonValue::Null) => generate_uuidv7(),
            Some(JsonValue::String(value)) => value.clone(),
            Some(_) => return Err(invalid("Row _id must be a string")),
        };
        let mut values = vec![
            SqlValue::Text(row_id),
            SqlValue::Text(self.instant.clone()),
            SqlValue::Text(self.instant.clone()),
        ];
        for field in &self.fields {
            let supplied = field
                .physical_name
                .as_deref()
                .and_then(|physical| row.get(physical))
                .or_else(|| row.get(&field.name))
                .or_else(|| row.get(&field.id));
            let value = match supplied {
                None => {
                    if field.field_type == FieldType::Checkbox {
                        SqlValue::Integer(0)
                    } else {
                        SqlValue::Null
                    }
                }
                Some(raw) => {
                    let normalized = normalize_value(field, raw)?;
                    coerce_value(field, &normalized).map_err(RuntimeErrorPayload::from_core)?
                }
            };
            values.push(value);
        }
        Ok(values)
    }

    /// Foreign-key check, single revision increment, COMMIT.
    pub fn commit(&mut self) -> RuntimeResult<LiteCsvTableInfo> {
        let mut service = self.service.take().ok_or_else(closed)?;
        let result = (|| -> RuntimeResult<LiteCsvTableInfo> {
            let conn = service.connection_mut();
            let violation: Option<i64> = conn
                .query_row(
                    "SELECT 1 FROM pragma_foreign_key_check LIMIT 1",
                    [],
                    |row| row.get(0),
                )
                .ok();
            if violation.is_some() {
                rollback_conn(conn);
                return Err(invalid("CSV import would leave a foreign-key violation"));
            }
            ddl::increment_revision(conn, &self.instant).map_err(RuntimeErrorPayload::from_core)?;
            conn.execute_batch("COMMIT").map_err(sql_err)?;
            Ok(self.table.clone())
        })();
        drop(service);
        result
    }

    /// Abandon the transaction. Idempotent; also runs on drop.
    pub fn rollback(&mut self) {
        if let Some(mut service) = self.service.take() {
            rollback_conn(service.connection_mut());
        }
    }
}

impl Drop for LiteCsvImport {
    fn drop(&mut self) {
        self.rollback();
    }
}

fn rollback_conn(conn: &mut rusqlite::Connection) {
    if !conn.is_autocommit() {
        let _ = conn.execute_batch("ROLLBACK");
    }
}

/// Adapt one planner-produced value to the canonical `coerce_value` input
/// for its Field type (see module docs for the accepted shapes).
fn normalize_value(field: &FieldMeta, raw: &JsonValue) -> RuntimeResult<JsonValue> {
    if raw.is_null() {
        return Ok(JsonValue::Null);
    }
    // JS BigInt marker for canonical int64 strings.
    if let Some(text) = raw
        .as_object()
        .filter(|object| object.len() == 1)
        .and_then(|object| object.get("$int64"))
        .and_then(JsonValue::as_str)
    {
        return Ok(JsonValue::String(text.to_string()));
    }
    match field.field_type {
        FieldType::Checkbox => match raw {
            JsonValue::Bool(value) => Ok(json!(*value)),
            JsonValue::Number(number) if number.as_i64() == Some(0) => Ok(json!(false)),
            JsonValue::Number(number) if number.as_i64() == Some(1) => Ok(json!(true)),
            JsonValue::String(text) if text.eq_ignore_ascii_case("true") => Ok(json!(true)),
            JsonValue::String(text) if text.eq_ignore_ascii_case("false") => Ok(json!(false)),
            _ => Err(invalid(format!(
                "Field {:?} (checkbox): value must be true or false",
                field.name
            ))),
        },
        FieldType::Number => match raw {
            JsonValue::Number(_) => Ok(raw.clone()),
            JsonValue::String(text) => text
                .trim()
                .parse::<f64>()
                .ok()
                .filter(|value| value.is_finite())
                .map(|value| json!(value))
                .ok_or_else(|| {
                    invalid(format!(
                        "Field {:?} (number): value must be a finite number",
                        field.name
                    ))
                }),
            _ => Err(invalid(format!(
                "Field {:?} (number): value must be a number",
                field.name
            ))),
        },
        FieldType::Integer
        | FieldType::Text
        | FieldType::Date
        | FieldType::Datetime
        | FieldType::Url
        | FieldType::Select => match raw {
            JsonValue::String(_) | JsonValue::Number(_) => Ok(raw.clone()),
            _ => Err(invalid(format!(
                "Field {:?} ({}): value must be text",
                field.name,
                field.field_type.as_str()
            ))),
        },
        other => Err(RuntimeErrorPayload::new(
            "unsupported",
            format!("Unsupported CSV Field type {}", other.as_str()),
        )),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use eidos_file_core::model::load_tables;

    fn plan() -> LiteCsvImportPlan {
        serde_json::from_value(json!({
            "tableName": "Tasks",
            "fileName": "tasks.csv",
            "rowCount": 2,
            "skippedRowCount": 0,
            "columns": [
                {"sourceIndex": 0, "sourceName": "Name", "name": "Name", "columnName": "Name", "type": "record-label"},
                {"sourceIndex": 1, "sourceName": "Count", "name": "Count", "columnName": "Count", "type": "number"},
                {"sourceIndex": 2, "sourceName": "Day", "name": "Day", "columnName": "Day", "type": "date"},
                {"sourceIndex": 3, "sourceName": "Done", "name": "Done", "columnName": "Done", "type": "checkbox"},
                {"sourceIndex": 4, "sourceName": "Big", "name": "Big", "columnName": "Big", "type": "integer"}
            ],
            "sampleRows": [],
            "issues": []
        }))
        .unwrap()
    }

    fn fixture() -> (tempfile::TempDir, std::path::PathBuf) {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("tasks.eidos");
        ddl::create_eidos_file(&path, Some("Tasks file")).unwrap();
        (dir, path)
    }

    fn row(value: &str) -> Map<String, JsonValue> {
        serde_json::from_value::<Map<String, JsonValue>>(serde_json::from_str(value).unwrap())
            .unwrap()
    }

    #[test]
    fn commit_creates_typed_table_and_rows_in_one_revision() {
        let (_dir, path) = fixture();
        let mut import = LiteCsvImport::begin(&path, &plan()).unwrap();
        assert_eq!(import.table().name, "Tasks");
        let appended = import
            .append(&[
                row(r#"{"Name":"Alpha","Count":1.5,"Day":"2027-01-02","Done":1,"Big":{"$int64":"9007199254740993"}}"#),
                row(r#"{"Name":"Beta","Count":null,"Day":null,"Done":0,"Big":null}"#),
            ])
            .unwrap();
        assert_eq!(appended, 2);
        let table = import.commit().unwrap();
        assert!(!table.id.is_empty());

        let service = RustRuntimeService::open(&path, true).unwrap();
        let conn = service.connection();
        let meta = eidos_file_core::model::load_file_meta(conn).unwrap();
        assert_eq!(meta.revision, 1);
        let tables = load_tables(conn).unwrap();
        assert_eq!(tables.len(), 1);
        let fields = load_fields(conn).unwrap();
        let day = fields.iter().find(|f| f.name == "Day").unwrap();
        assert_eq!(day.field_type, FieldType::Date);
        let views = eidos_file_core::model::load_views(conn).unwrap();
        assert_eq!(views.len(), 1);
        assert_eq!(views[0].view_type, "grid");
        let (name, count, big, done, day_value): (String, Option<f64>, Option<i64>, i64, Option<String>) =
            conn.query_row(
                "SELECT \"Name\",\"Count\",\"Big\",\"Done\",\"Day\" FROM \"Tasks\" ORDER BY \"Name\"",
                [],
                |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?, row.get(3)?, row.get(4)?)),
            )
            .unwrap();
        assert_eq!(
            (name.as_str(), count, big, done),
            ("Alpha", Some(1.5), Some(9007199254740993), 1)
        );
        assert_eq!(day_value.as_deref(), Some("2027-01-02"));
        let beta_done: i64 = conn
            .query_row(
                "SELECT \"Done\" FROM \"Tasks\" WHERE \"Name\"='Beta'",
                [],
                |row| row.get(0),
            )
            .unwrap();
        assert_eq!(beta_done, 0);
    }

    #[test]
    fn rollback_leaves_no_table_and_no_revision() {
        let (_dir, path) = fixture();
        let mut import = LiteCsvImport::begin(&path, &plan()).unwrap();
        import
            .append(&[row(
                r#"{"Name":"Alpha","Count":1,"Day":null,"Done":1,"Big":null}"#,
            )])
            .unwrap();
        import.rollback();
        import.rollback();

        let service = RustRuntimeService::open(&path, true).unwrap();
        let conn = service.connection();
        assert_eq!(
            eidos_file_core::model::load_file_meta(conn)
                .unwrap()
                .revision,
            0
        );
        assert!(load_tables(conn).unwrap().is_empty());
    }

    #[test]
    fn empty_append_commit_creates_empty_table() {
        let (_dir, path) = fixture();
        let mut import = LiteCsvImport::begin(&path, &plan()).unwrap();
        assert_eq!(import.append(&[]).unwrap(), 0);
        import.commit().unwrap();
        let service = RustRuntimeService::open(&path, true).unwrap();
        let count: i64 = service
            .connection()
            .query_row("SELECT count(*) FROM \"Tasks\"", [], |row| row.get(0))
            .unwrap();
        assert_eq!(count, 0);
    }

    #[test]
    fn invalid_value_can_still_roll_back() {
        let (_dir, path) = fixture();
        let mut import = LiteCsvImport::begin(&path, &plan()).unwrap();
        let error = import
            .append(&[row(
                r#"{"Name":"Alpha","Count":"nope","Day":null,"Done":1,"Big":null}"#,
            )])
            .unwrap_err();
        assert_eq!(error.code, "invalid-request");
        import.rollback();
        let service = RustRuntimeService::open(&path, true).unwrap();
        assert!(load_tables(service.connection()).unwrap().is_empty());
    }

    #[test]
    fn unsupported_virtual_table_is_not_exempted_from_validation() {
        let (_dir, path) = fixture();
        {
            let conn = rusqlite::Connection::open(&path).unwrap();
            // The fixture row intentionally carries only minimal metadata;
            // keep FK enforcement off so the dangling label reference does
            // not mask the virtual-table validation filtering under test.
            conn.execute_batch(
                "PRAGMA foreign_keys=OFF; CREATE VIRTUAL TABLE \"VFiles\" USING fts5(name)",
            )
            .unwrap();
            let instant = eidos_file_core::time::now_instant();
            let table_id = generate_uuidv7();
            let label_id = generate_uuidv7();
            conn.execute(
                "INSERT INTO eidos__tables(id,name,physical_name,label_field_id,position,settings_json,created_at,updated_at) VALUES(?,?,?,?,0,?,?,?)",
                rusqlite::params![
                    table_id,
                    "VFiles",
                    "VFiles",
                    label_id,
                    r#"{"tableType":"virtual","vtabModule":"fts5"}"#,
                    instant,
                    instant,
                ],
            )
            .unwrap();
            conn.execute(
                "INSERT INTO eidos__fields(id,table_id,name,physical_name,type,system_role,nullable,position,settings_json,created_at,updated_at) VALUES(?,?,?,'Path','text',NULL,1,0,'{}',?,?)",
                rusqlite::params![label_id, table_id, "Path", instant, instant],
            )
            .unwrap();
            for (name, kind, role, position) in [
                ("_id", "text", "row-id", -3),
                ("_created_at", "datetime", "created-time", -2),
                ("_updated_at", "datetime", "updated-time", -1),
            ] {
                conn.execute(
                    "INSERT INTO eidos__fields(id,table_id,name,physical_name,type,system_role,nullable,position,settings_json,created_at,updated_at) VALUES(?,?,?,?,?,?,0,?,'{}',?,?)",
                    rusqlite::params![
                        generate_uuidv7(),
                        table_id,
                        name,
                        name,
                        kind,
                        role,
                        position,
                        instant,
                        instant,
                    ],
                )
                .unwrap();
            }
        }
        // fts5 is not a Lite-supported vtab module (only fs_meta with its
        // capability evidence is), so its physical-shape diagnostics are
        // not exempted: begin must reject before opening a transaction,
        // exactly like a forged virtual marking on an ordinary table.
        let error = LiteCsvImport::begin(&path, &plan()).err().unwrap();
        assert_eq!(error.code, "corrupt-file");
        assert!(
            error.message.contains("STRICT, WITHOUT ROWID"),
            "unexpected error: {error}"
        );
        let service = RustRuntimeService::open(&path, true).unwrap();
        assert_eq!(
            eidos_file_core::model::load_file_meta(service.connection())
                .unwrap()
                .revision,
            0
        );
        let names: Vec<String> = load_tables(service.connection())
            .unwrap()
            .into_iter()
            .map(|table| table.name)
            .collect();
        assert_eq!(names, ["VFiles"]);
    }

    #[test]
    fn custom_names_and_duplicate_table_are_rejected() {
        let (_dir, path) = fixture();
        let mut custom = plan();
        custom.table_name = "My Tasks".to_string();
        custom.columns[1].name = "Total".to_string();
        custom.columns[1].column_name = Some("Total".to_string());
        let mut import = LiteCsvImport::begin(&path, &custom).unwrap();
        import
            .append(&[row(
                r#"{"Name":"Alpha","Total":2,"Day":null,"Done":1,"Big":null}"#,
            )])
            .unwrap();
        import.commit().unwrap();

        let error = LiteCsvImport::begin(&path, &custom).err().unwrap();
        assert_eq!(error.code, "already-exists");
        let service = RustRuntimeService::open(&path, true).unwrap();
        assert_eq!(load_tables(service.connection()).unwrap().len(), 1);
    }
}
