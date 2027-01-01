//! Private, synchronous host bridge for the native Rust Runtime.
//!
//! These operations back `RuntimeHostBridge` / `EidosLiteFileRuntime` in
//! TypeScript (`packages/eidos-file/src/runtime-service.ts`,
//! `apps/eidos-lite-desktop/src/runtime/eidos-file-runtime.ts`) for hosts
//! that embed `RustRuntimeService` directly, notably the N-API binding in
//! `crates/eidos-file-runtime-napi` (`NativeEidosRuntime::hostCall`).
//!
//! This surface is intentionally separate from the public RuntimeClient
//! wire: `RustRuntimeService::invoke_wire_json` does not accept any of
//! these method names, and neither do the N-API `call` / `readAsync`
//! entry points. Hosts reach them only through the private `hostCall`
//! boundary on the same instance (and therefore the same connection and
//! serial queue as ordinary Runtime calls).

use std::collections::{HashMap, HashSet};
use std::fs::OpenOptions;
use std::path::Path;
use std::time::Duration;

use eidos_file_core::error::EidosError;
use eidos_file_core::id::{generate_uuidv7, is_valid_uuidv7};
use eidos_file_core::jcs;
use eidos_file_core::model::{
    FieldMeta, FieldType, TableMeta, load_fields, load_tables, load_views,
};
use eidos_file_core::naming::quote_identifier;
use eidos_file_core::validate::{Severity, ValidationLevel, validate as core_validate};
use eidos_file_core::values::coerce_value;
use rusqlite::types::Value as SqlValue;
use rusqlite::{Connection, OpenFlags, OptionalExtension, TransactionBehavior, params_from_iter};
use serde_json::{Map, Value as JsonValue};

use crate::contract::{RuntimeErrorPayload, RuntimeResult};
use crate::service::RustRuntimeService;

fn invalid_request(message: impl Into<String>) -> RuntimeErrorPayload {
    RuntimeErrorPayload::new("invalid-request", message)
}

fn with_path(mut payload: RuntimeErrorPayload, path: &str) -> RuntimeErrorPayload {
    payload.extra.get_or_insert_with(Default::default).path = Some(path.to_string());
    payload
}

fn adapter_error(error: rusqlite::Error) -> RuntimeErrorPayload {
    RuntimeErrorPayload::new("adapter-error", error.to_string())
}

fn parse_request(method: &str, request_json: &str) -> RuntimeResult<Map<String, JsonValue>> {
    let parsed: JsonValue = serde_json::from_str(request_json)
        .map_err(|e| invalid_request(format!("Invalid {method} request: {e}")))?;
    parsed
        .as_object()
        .cloned()
        .ok_or_else(|| invalid_request(format!("Invalid {method} request: expected an object")))
}

fn require_object(method: &str, request_json: &str) -> RuntimeResult<()> {
    parse_request(method, request_json)?;
    Ok(())
}

/// Dispatch one private host call. Returns the JSON response string
/// (`"null"` for unit results), mirroring the TS host bridge shapes
/// consumed by `rust-runtime-adapter.ts`.
pub fn invoke_host_call(
    service: &mut RustRuntimeService,
    method: &str,
    request_json: &str,
) -> RuntimeResult<String> {
    match method {
        "validateOpen" => {
            require_object(method, request_json)?;
            validate_open(service)?;
            Ok("null".to_string())
        }
        "declaredVtabs" => {
            require_object(method, request_json)?;
            let vtabs = declared_vtabs(service.connection())?;
            serde_json::to_string(&JsonValue::Array(vtabs)).map_err(|e| {
                RuntimeErrorPayload::new("fatal", format!("Serialize declaredVtabs: {e}"))
            })
        }
        "assertAssetWritable" => {
            require_object(method, request_json)?;
            assert_asset_writable(service)?;
            Ok("null".to_string())
        }
        "allocateFileEntry" => {
            let entry = allocate_file_entry(request_json)?;
            serde_json::to_string(&entry).map_err(|e| {
                RuntimeErrorPayload::new("fatal", format!("Serialize allocateFileEntry: {e}"))
            })
        }
        "findFileEntries" => {
            let ids = parse_entry_ids(request_json)?;
            let entries = find_file_entries(service, &ids)?;
            serde_json::to_string(&JsonValue::Object(entries)).map_err(|e| {
                RuntimeErrorPayload::new("fatal", format!("Serialize findFileEntries: {e}"))
            })
        }
        "writeSnapshot" => {
            let (destination_path, max_bytes) = parse_write_snapshot_request(request_json)?;
            write_snapshot(service, &destination_path, &max_bytes)?;
            Ok("null".to_string())
        }
        other => Err(RuntimeErrorPayload::new(
            "unsupported",
            format!("Unknown host method: {other}"),
        )),
    }
}

fn is_virtual_table(table: &TableMeta) -> bool {
    let settings: JsonValue = serde_json::from_str(&table.settings_json).unwrap_or(JsonValue::Null);
    settings.get("tableType").and_then(JsonValue::as_str) == Some("virtual")
        || settings
            .get("vtabModule")
            .and_then(JsonValue::as_str)
            .is_some()
}

/// Vtab modules this build knows how to support when the extension is
/// actually loaded on the connection (mirrors TS `SUPPORTED_VTAB_MODULES`).
const SUPPORTED_VTAB_MODULES: [&str; 1] = ["fs_meta"];

fn fs_meta_probe_passes(conn: &Connection) -> bool {
    let probe = || -> rusqlite::Result<bool> {
        let mode: String = conn.query_row("SELECT fs_meta_root_mode()", [], |row| row.get(0))?;
        let capabilities: String =
            conn.query_row("SELECT fs_meta_capabilities()", [], |row| row.get(0))?;
        let supported: JsonValue = serde_json::from_str(&capabilities).unwrap_or(JsonValue::Null);
        Ok(mode == "database"
            && [
                "storage-keys",
                "metadata-rollback",
                "database-relative-uris",
                "attr-index",
            ]
            .iter()
            .all(|capability| {
                supported.as_array().is_some_and(|items| {
                    items.iter().any(|item| item.as_str() == Some(*capability))
                })
            }))
    };
    probe().unwrap_or(false)
}

/// Modules with a live, supported extension registered on this connection:
/// present in `PRAGMA module_list` and, for `fs_meta`, passing the portable
/// capability probe. File metadata alone can never satisfy this.
fn loaded_supported_vtab_modules(conn: &Connection) -> HashSet<String> {
    let mut loaded: HashSet<String> = HashSet::new();
    let modules = (|| -> rusqlite::Result<Vec<String>> {
        let mut statement = conn.prepare("PRAGMA module_list")?;
        let rows = statement.query_map([], |row| row.get::<_, String>(0))?;
        rows.collect()
    })()
    .unwrap_or_default();
    for module in SUPPORTED_VTAB_MODULES {
        if !modules.iter().any(|name| name == module) {
            continue;
        }
        let supported = module != "fs_meta" || fs_meta_probe_passes(conn);
        if supported {
            loaded.insert(module.to_string());
        }
    }
    loaded
}

fn feature_rows(conn: &Connection) -> RuntimeResult<Vec<(String, String, i64)>> {
    let exists: bool = conn
        .query_row(
            "SELECT EXISTS(SELECT 1 FROM sqlite_schema WHERE type='table' AND name='eidos__features')",
            [],
            |row| row.get(0),
        )
        .map_err(adapter_error)?;
    if !exists {
        return Ok(Vec::new());
    }
    let mut statement = conn
        .prepare("SELECT name, version, required FROM eidos__features ORDER BY name")
        .map_err(adapter_error)?;
    let rows = statement
        .query_map([], |row| {
            Ok((
                row.get::<_, String>(0)?,
                row.get::<_, String>(1)?,
                row.get::<_, i64>(2)?,
            ))
        })
        .map_err(adapter_error)?;
    rows.collect::<std::result::Result<Vec<_>, _>>()
        .map_err(adapter_error)
}

/// Declared `vtab:*` features of the open file, read on the Runtime's own
/// connection so Lite hosts need no second (probe) connection to the same
/// WAL database. Names keep the stored `vtab:<module>` form.
pub fn declared_vtabs(conn: &Connection) -> RuntimeResult<Vec<JsonValue>> {
    let mut declared = Vec::new();
    for (name, _version, required) in feature_rows(conn)? {
        if name.starts_with("vtab:") {
            declared.push(serde_json::json!({ "name": name, "required": required }));
        }
    }
    Ok(declared)
}

/// Virtual-table IDs whose physical exemption is justified by evidence on
/// this connection, not settings alone: the table settings mark it virtual,
/// `sqlite_schema` holds a real `CREATE VIRTUAL TABLE ... USING <module>`
/// declaration for its physical name, and a named module is loaded and
/// supported here. A forged `vtabModule` on an ordinary STRICT table does
/// not qualify.
fn evidenced_virtual_table_ids(
    conn: &Connection,
    tables: &[TableMeta],
    supported_modules: &HashSet<String>,
) -> HashSet<String> {
    let mut ids = HashSet::new();
    for table in tables {
        let settings: JsonValue =
            serde_json::from_str(&table.settings_json).unwrap_or(JsonValue::Null);
        let named_module = settings.get("vtabModule").and_then(JsonValue::as_str);
        let marked_virtual = settings.get("tableType").and_then(JsonValue::as_str)
            == Some("virtual")
            || named_module.is_some();
        if !marked_virtual {
            continue;
        }
        if let Some(module) = named_module
            && !supported_modules.contains(module)
        {
            continue;
        }
        let declaration: Option<String> = conn
            .query_row(
                "SELECT sql FROM sqlite_schema WHERE type='table' AND name=?",
                [&table.physical_name],
                |row| row.get(0),
            )
            .optional()
            .ok()
            .flatten();
        let Some(declaration) = declaration else {
            continue;
        };
        let upper = declaration.to_uppercase();
        let trimmed = upper.trim_start();
        if !trimmed.starts_with("CREATE VIRTUAL TABLE") {
            continue;
        }
        if let Some(module) = named_module
            && !upper.contains(&format!("USING {}", module.to_uppercase()))
        {
            continue;
        }
        ids.insert(table.id.clone());
    }
    ids
}

/// Lite-wide connection validation: core validation plus narrowly scoped
/// recognition of vtab features/virtual tables that are evidenced on this
/// connection (see `loaded_supported_vtab_modules` and
/// `evidenced_virtual_table_ids`). Unknown required features (including
/// `vtab:*` modules that are unsupported or not loaded) and every other
/// diagnostic still fail with `corrupt-file`.
pub fn validate_lite_connection(conn: &Connection, level: ValidationLevel) -> RuntimeResult<()> {
    let report = core_validate(conn, level, 1000).map_err(RuntimeErrorPayload::from_core)?;
    let supported_modules = loaded_supported_vtab_modules(conn);
    let mut accepted_features: HashSet<String> = HashSet::new();
    for (name, version, required) in feature_rows(conn)? {
        let Some(module) = name.strip_prefix("vtab:") else {
            continue;
        };
        if required == 1 && version == "1.0.0" && supported_modules.contains(module) {
            accepted_features.insert(name);
        }
    }
    let tables = load_tables(conn).map_err(RuntimeErrorPayload::from_core)?;
    let virtual_ids = evidenced_virtual_table_ids(conn, &tables, &supported_modules);

    let mut errors: Vec<String> = Vec::new();
    for diagnostic in &report.diagnostics {
        if diagnostic.severity > Severity::Error {
            continue;
        }
        let feature_exempt = diagnostic.code == "file-feature-unsupported"
            && accepted_features
                .iter()
                .any(|name| diagnostic.path == format!("/eidos__features/{name}"));
        let shape_exempt = matches!(
            diagnostic.code.as_str(),
            "file-physical-schema-invalid" | "file-trigger-invalid"
        ) && virtual_ids
            .iter()
            .any(|id| diagnostic.path.starts_with(&format!("/tables/{id}/")));
        if !feature_exempt && !shape_exempt {
            errors.push(diagnostic.message.clone());
        }
    }
    if !errors.is_empty() {
        return Err(RuntimeErrorPayload::new("corrupt-file", errors.join("; ")));
    }
    Ok(())
}

/// Validates a freshly opened file after any declared vtab extensions have
/// been loaded, mirroring TS `Runtime.open` + `createRuntimeBinding`:
///
/// - read-only instances check identity only; read-write instances check
///   the full structural level. A failing check is `corrupt-file`.
/// - Validation goes through `validate_lite_connection`, which exempts
///   evidenced virtual tables from STRICT/WITHOUT ROWID physical-shape
///   and row-id trigger diagnostics and accepts required `vtab:*`
///   features only when the module is loaded and supported on this
///   connection. Every other diagnostic still applies.
/// - Files with unsupported derived fields open successfully but stay
///   effectively read-only (later writes, including asset writes, fail
///   with `unsupported`), again as in TS.
/// - For a writable instance without unsupported fields, calendar view
///   indexes are created (`optimizeViewQueries`); this runs inside one
///   immediate transaction and is skipped for read-only or virtual
///   tables, whose query planning belongs to the vtab module.
pub fn validate_open(service: &mut RustRuntimeService) -> RuntimeResult<()> {
    let read_only = service.is_read_only();
    let level = if read_only {
        ValidationLevel::Identity
    } else {
        ValidationLevel::Structural
    };
    validate_lite_connection(service.connection(), level)?;

    if !read_only && !service.has_unsupported_derived_fields()? {
        optimize_view_queries(service)?;
    }
    Ok(())
}

fn optimize_view_queries(service: &mut RustRuntimeService) -> RuntimeResult<()> {
    let conn = service.connection();
    let tables = load_tables(conn).map_err(RuntimeErrorPayload::from_core)?;
    let fields = load_fields(conn).map_err(RuntimeErrorPayload::from_core)?;
    let views = load_views(conn).map_err(RuntimeErrorPayload::from_core)?;

    let virtual_ids: HashSet<&str> = tables
        .iter()
        .filter(|table| is_virtual_table(table))
        .map(|table| table.id.as_str())
        .collect();

    let mut by_table: Vec<(String, Vec<String>)> = Vec::new();
    for view in views.iter().filter(|view| view.view_type == "calendar") {
        let layout: JsonValue = serde_json::from_str(&view.layout_json).unwrap_or(JsonValue::Null);
        let Some(date_field) = layout.get("dateField").and_then(JsonValue::as_str) else {
            continue;
        };
        match by_table
            .iter_mut()
            .find(|(table_id, _)| table_id == &view.table_id)
        {
            Some((_, keys)) => keys.push(date_field.to_string()),
            None => by_table.push((view.table_id.clone(), vec![date_field.to_string()])),
        }
    }

    let mut indexed_fields: HashSet<String> = HashSet::new();
    let mut statements: Vec<String> = Vec::new();
    for (table_id, keys) in &by_table {
        // Virtual tables own their query planning and cannot accept indexes.
        if virtual_ids.contains(table_id.as_str()) {
            continue;
        }
        let Some(table) = tables.iter().find(|table| &table.id == table_id) else {
            continue;
        };
        let table_fields: Vec<&FieldMeta> = fields
            .iter()
            .filter(|field| &field.table_id == table_id)
            .collect();
        for date_field in keys {
            let Some(field) = table_fields.iter().find(|field| {
                field.id == *date_field
                    || field.physical_name.as_deref() == Some(date_field.as_str())
            }) else {
                continue;
            };
            // Formula/Lookup/inverse-relation fields are derived and have no
            // physical column; only stored date/datetime columns (including
            // the created-time / last-edited-time system roles, stored as
            // datetime) can carry a calendar index.
            if !matches!(field.field_type, FieldType::Date | FieldType::Datetime)
                || !indexed_fields.insert(field.id.clone())
            {
                continue;
            }
            let Some(column) = field.physical_name.as_deref() else {
                continue;
            };
            let index_name = format!("idx_eidos_calendar_{}", field.id.replace('-', ""));
            let create: eidos_file_core::error::Result<String> = (|| {
                Ok(format!(
                    "CREATE INDEX IF NOT EXISTS {} ON {} ({} COLLATE BINARY)",
                    quote_identifier(&index_name)?,
                    quote_identifier(&table.physical_name)?,
                    quote_identifier(column)?,
                ))
            })();
            match create {
                Ok(sql) => statements.push(sql),
                Err(_) => continue,
            }
        }
    }

    if statements.is_empty() {
        return Ok(());
    }
    let tx = service
        .connection_mut()
        .transaction_with_behavior(TransactionBehavior::Immediate)
        .map_err(adapter_error)?;
    for sql in &statements {
        tx.execute_batch(sql).map_err(adapter_error)?;
    }
    tx.commit().map_err(adapter_error)
}

/// Mirrors the TS host bridge `assertAssetWritable`: asset writes require a
/// read-write instance whose derived fields are all supported.
pub fn assert_asset_writable(service: &mut RustRuntimeService) -> RuntimeResult<()> {
    if service.is_read_only() {
        return Err(RuntimeErrorPayload::new(
            "unsupported",
            "Asset writes are unavailable read-only",
        ));
    }
    if service.has_unsupported_derived_fields()? {
        return Err(RuntimeErrorPayload::new(
            "unsupported",
            "This file requires a newer Eidos version and is available read-only",
        ));
    }
    Ok(())
}

fn file_field() -> FieldMeta {
    FieldMeta {
        id: "00000000-0000-7000-8000-000000000000".to_string(),
        table_id: "00000000-0000-7000-8000-000000000000".to_string(),
        name: "file".to_string(),
        physical_name: Some("file".to_string()),
        field_type: FieldType::File,
        system_role: None,
        nullable: false,
        position: 0,
        settings_json: "{}".to_string(),
        created_at: String::new(),
        updated_at: String::new(),
    }
}

/// Mirrors TS `EidosRuntimeService.allocateFileEntry`: reserve a fresh
/// UUIDv7 identity and validate the complete entry (media type, canonical
/// int64 size, URI class, inline-image consistency, canonical JSON size)
/// through the same §8.3 coercion used for stored File values.
pub fn allocate_file_entry(request_json: &str) -> RuntimeResult<JsonValue> {
    let request = parse_request("allocateFileEntry", request_json)?;
    let text = |key: &str| -> RuntimeResult<String> {
        request
            .get(key)
            .and_then(JsonValue::as_str)
            .map(str::to_string)
            .ok_or_else(|| {
                with_path(
                    RuntimeErrorPayload::new(
                        "invalid-value",
                        format!("\"{key}\" must be a string"),
                    ),
                    &format!("/{key}"),
                )
            })
    };
    let name = text("name")?;
    let media_type = text("mediaType")?;
    let size = text("size")?;
    let uri = text("uri")?;

    let extensions = match request.get("extensions") {
        None | Some(JsonValue::Null) => Map::new(),
        Some(JsonValue::Object(map)) => map.clone(),
        Some(_) => {
            return Err(with_path(
                RuntimeErrorPayload::new("invalid-value", "\"extensions\" must be an object"),
                "/extensions",
            ));
        }
    };
    for key in ["id", "name", "mediaType", "size", "uri"] {
        if extensions.contains_key(key) {
            return Err(with_path(
                RuntimeErrorPayload::new(
                    "invalid-request",
                    "File entry extension collides with required member",
                ),
                &format!("/extensions/{key}"),
            ));
        }
    }

    let mut id = None;
    for _ in 0..16 {
        let candidate = generate_uuidv7();
        if is_valid_uuidv7(&candidate) {
            id = Some(candidate);
            break;
        }
    }
    let Some(id) = id else {
        return Err(RuntimeErrorPayload::new(
            "fatal",
            "UUIDv7 generator produced an invalid identity",
        ));
    };

    let mut entry = extensions;
    entry.insert("id".to_string(), JsonValue::String(id));
    entry.insert("name".to_string(), JsonValue::String(name));
    entry.insert("mediaType".to_string(), JsonValue::String(media_type));
    entry.insert("size".to_string(), JsonValue::String(size));
    entry.insert("uri".to_string(), JsonValue::String(uri));
    let entry_value = JsonValue::Object(entry);

    coerce_value(&file_field(), &JsonValue::Array(vec![entry_value.clone()])).map_err(|error| {
        let code = if matches!(error, EidosError::ResourceLimit(_)) {
            "resource-limit"
        } else {
            "invalid-value"
        };
        RuntimeErrorPayload::new(code, error.to_string())
    })?;
    Ok(entry_value)
}

fn parse_entry_ids(request_json: &str) -> RuntimeResult<Vec<String>> {
    let request = parse_request("findFileEntries", request_json)?;
    let raw = request
        .get("ids")
        .and_then(JsonValue::as_array)
        .ok_or_else(|| {
            with_path(
                RuntimeErrorPayload::new("invalid-request", "\"ids\" must be an array of strings"),
                "/ids",
            )
        })?;
    let mut seen: HashSet<String> = HashSet::new();
    let mut ids = Vec::new();
    for item in raw {
        let Some(id) = item.as_str() else {
            return Err(with_path(
                RuntimeErrorPayload::new("invalid-request", "\"ids\" must be an array of strings"),
                "/ids",
            ));
        };
        if seen.insert(id.to_string()) {
            ids.push(id.to_string());
        }
    }
    Ok(ids)
}

/// Batch form of TS `findEidosFileEntry` / `findEidosFileEntryBatch`:
/// one fresh scan per physical File column, canonical-value validation
/// (including the canonical-JSON requirement), and a hard error when one
/// ID resolves to conflicting metadata. IDs with no stored entry are
/// absent from the returned record.
///
/// The one exception to ordinary canonical validation is an evidenced
/// fs_meta system File column of a Space catalog (`root = ".."`): the
/// extension stores database-relative URIs prefixed with `../`, which
/// the contained-relative URI rule rightly rejects for ordinary fields.
/// Those columns are rebased exactly as `RustRuntimeService::read_cell`
/// rebases them (strip `../`, then the same §8.3 coercion) before the
/// entry is returned. Evidence is required — the table must be marked
/// `vtabModule = "fs_meta"` with that root, the field must be the system
/// `file` column, `sqlite_schema` must hold a real
/// `CREATE VIRTUAL TABLE ... USING fs_meta` declaration, and the module
/// must be loaded and supported on this connection — so forged metadata
/// on an ordinary table never gains the exemption, and a missing `../`
/// prefix in such a column is still an error, never silently accepted.
fn fs_meta_space_file_column(
    table_settings_json: &str,
    field_settings_json: &str,
    column_name: &str,
    declaration: Option<&str>,
    loaded_modules: &HashSet<String>,
) -> bool {
    if column_name != "file" || !loaded_modules.contains("fs_meta") {
        return false;
    }
    let table_settings: JsonValue =
        serde_json::from_str(table_settings_json).unwrap_or(JsonValue::Null);
    if table_settings.get("vtabModule").and_then(JsonValue::as_str) != Some("fs_meta") {
        return false;
    }
    let root = table_settings
        .get("vtabConfig")
        .and_then(|config| config.get("root"))
        .and_then(JsonValue::as_str);
    if root != Some("..") {
        return false;
    }
    let field_settings: JsonValue =
        serde_json::from_str(field_settings_json).unwrap_or(JsonValue::Null);
    let is_system = match field_settings.get("isSystem") {
        Some(JsonValue::Bool(value)) => *value,
        Some(JsonValue::Number(number)) => number.as_i64() == Some(1),
        _ => false,
    };
    if !is_system {
        return false;
    }
    let Some(declaration) = declaration else {
        return false;
    };
    let upper = declaration.to_uppercase();
    upper.trim_start().starts_with("CREATE VIRTUAL TABLE") && upper.contains("USING FS_META")
}

/// Validates one stored Space-catalog fs_meta File value the way
/// `RustRuntimeService::read_cell` does for `space_file_columns`: every
/// entry URI must carry the `../` database-relative prefix, which is
/// stripped, and the rebased array must pass the same §8.3 coercion an
/// ordinary File value passes. Any failure stays `corrupt-file`.
fn space_catalog_file_value(encoded: &str, field: &FieldMeta) -> RuntimeResult<JsonValue> {
    let invalid = || RuntimeErrorPayload::new("corrupt-file", "Invalid stored File value");
    let parsed: JsonValue = serde_json::from_str(encoded).map_err(|_| invalid())?;
    let Some(entries) = parsed.as_array() else {
        return Err(invalid());
    };
    let mut rebased = Vec::with_capacity(entries.len());
    for entry in entries {
        let Some(object) = entry.as_object() else {
            return Err(invalid());
        };
        let Some(uri) = object
            .get("uri")
            .and_then(JsonValue::as_str)
            .and_then(|uri| uri.strip_prefix("../"))
        else {
            return Err(invalid());
        };
        let mut object = object.clone();
        object.insert("uri".to_string(), JsonValue::String(uri.to_string()));
        rebased.push(JsonValue::Object(object));
    }
    let value = JsonValue::Array(rebased);
    coerce_value(field, &value).map_err(|_| invalid())?;
    Ok(value)
}

pub fn find_file_entries(
    service: &RustRuntimeService,
    ids: &[String],
) -> RuntimeResult<Map<String, JsonValue>> {
    let mut result = Map::new();
    if ids.is_empty() {
        return Ok(result);
    }
    let conn = service.connection();
    let mut statement = conn
        .prepare(
            "SELECT t.physical_name, f.physical_name, t.settings_json, \
                    f.settings_json, s.sql \
             FROM eidos__fields f JOIN eidos__tables t ON t.id = f.table_id \
             LEFT JOIN main.sqlite_schema s \
               ON s.type = 'table' AND s.name = t.physical_name \
             WHERE f.type = 'file' AND f.physical_name IS NOT NULL \
             ORDER BY f.table_id COLLATE BINARY, f.id COLLATE BINARY",
        )
        .map_err(adapter_error)?;
    let loaded_modules = loaded_supported_vtab_modules(conn);
    let fields: Vec<(String, String, bool)> = statement
        .query_map([], |row| {
            Ok((
                row.get::<_, String>(0)?,
                row.get::<_, String>(1)?,
                row.get::<_, String>(2)?,
                row.get::<_, String>(3)?,
                row.get::<_, Option<String>>(4)?,
            ))
        })
        .map_err(adapter_error)?
        .collect::<std::result::Result<Vec<_>, _>>()
        .map_err(adapter_error)?
        .into_iter()
        .map(
            |(table_name, column_name, table_settings, field_settings, declaration)| {
                let rebased = fs_meta_space_file_column(
                    &table_settings,
                    &field_settings,
                    &column_name,
                    declaration.as_deref(),
                    &loaded_modules,
                );
                (table_name, column_name, rebased)
            },
        )
        .collect();

    let invalid = || RuntimeErrorPayload::new("corrupt-file", "Invalid stored File value");
    let mut matched: HashMap<String, JsonValue> = HashMap::new();
    let mut canonical_by_id: HashMap<String, String> = HashMap::new();
    let field = file_field();

    for chunk in ids.chunks(500) {
        let wanted: HashSet<&str> = chunk.iter().map(String::as_str).collect();
        let placeholders = chunk.iter().map(|_| "?").collect::<Vec<_>>().join(", ");
        for (table_name, column_name, rebased_space_column) in &fields {
            let table = quote_identifier(table_name).map_err(|_| invalid())?;
            let column = quote_identifier(column_name).map_err(|_| invalid())?;
            let sql = format!(
                "SELECT {column} AS value FROM {table} \
                 WHERE {column} IS NOT NULL \
                   AND (json_valid({column}) = 0 OR EXISTS ( \
                     SELECT 1 FROM json_each({column}) item \
                     WHERE json_extract(item.value, '$.id') IN ({placeholders}) \
                   ))"
            );
            let mut query = conn.prepare(&sql).map_err(adapter_error)?;
            let values: Vec<SqlValue> = query
                .query_map(params_from_iter(chunk.iter()), |row| {
                    row.get::<_, SqlValue>(0)
                })
                .map_err(adapter_error)?
                .collect::<std::result::Result<Vec<_>, _>>()
                .map_err(adapter_error)?;
            for value in values {
                let SqlValue::Text(encoded) = value else {
                    return Err(RuntimeErrorPayload::new(
                        "corrupt-file",
                        "Stored File value is not TEXT",
                    ));
                };
                if encoded.len() > eidos_file_core::values::MAX_JSON_CELL_OCTETS {
                    return Err(RuntimeErrorPayload::new(
                        "resource-limit",
                        "File value exceeds the 16 MiB canonical JSON limit",
                    ));
                }
                let parsed = if *rebased_space_column {
                    space_catalog_file_value(&encoded, &field)?
                } else {
                    let parsed: JsonValue =
                        serde_json::from_str(&encoded).map_err(|_| invalid())?;
                    let canonical = coerce_value(&field, &parsed).map_err(|_| invalid())?;
                    let SqlValue::Text(canonical) = canonical else {
                        return Err(invalid());
                    };
                    if canonical != encoded {
                        return Err(invalid());
                    }
                    parsed
                };
                let Some(entries) = parsed.as_array() else {
                    return Err(invalid());
                };
                for entry in entries {
                    let Some(entry_id) = entry.get("id").and_then(JsonValue::as_str) else {
                        continue;
                    };
                    if !wanted.contains(entry_id) {
                        continue;
                    }
                    let canonical_entry = jcs::to_jcs(entry).map_err(|_| invalid())?;
                    if let Some(prior) = canonical_by_id.get(entry_id)
                        && prior != &canonical_entry
                    {
                        return Err(RuntimeErrorPayload::new(
                            "corrupt-file",
                            "File entry ID resolves to conflicting metadata",
                        ));
                    }
                    canonical_by_id.insert(entry_id.to_string(), canonical_entry);
                    matched.insert(entry_id.to_string(), entry.clone());
                }
            }
        }
    }

    for id in ids {
        if let Some(entry) = matched.remove(id) {
            result.insert(id.clone(), entry);
        }
    }
    Ok(result)
}

fn parse_non_negative_int64(value: &str, key: &str) -> RuntimeResult<u64> {
    let invalid = || {
        with_path(
            RuntimeErrorPayload::new(
                "invalid-request",
                format!("\"{key}\" must be a canonical non-negative integer"),
            ),
            &format!("/{key}"),
        )
    };
    if value.is_empty()
        || !value.bytes().all(|byte| byte.is_ascii_digit())
        || (value.len() > 1 && value.starts_with('0'))
    {
        return Err(invalid());
    }
    let parsed: u64 = value.parse().map_err(|_| invalid())?;
    if parsed > i64::MAX as u64 {
        return Err(invalid());
    }
    Ok(parsed)
}

fn parse_write_snapshot_request(request_json: &str) -> RuntimeResult<(String, String)> {
    let request = parse_request("writeSnapshot", request_json)?;
    let destination_path = request
        .get("destinationPath")
        .and_then(JsonValue::as_str)
        .filter(|path| !path.is_empty())
        .ok_or_else(|| {
            with_path(
                RuntimeErrorPayload::new(
                    "invalid-request",
                    "\"destinationPath\" must be a non-empty string",
                ),
                "/destinationPath",
            )
        })?
        .to_string();
    let max_bytes = request
        .get("maxBytes")
        .and_then(JsonValue::as_str)
        .ok_or_else(|| {
            with_path(
                RuntimeErrorPayload::new("invalid-request", "\"maxBytes\" must be a string"),
                "/maxBytes",
            )
        })?
        .to_string();
    parse_non_negative_int64(&max_bytes, "maxBytes")?;
    Ok((destination_path, max_bytes))
}

fn remove_snapshot_sidecars(destination: &Path) {
    let _ = std::fs::remove_file(destination);
    for suffix in ["-wal", "-shm", "-journal"] {
        let mut sidecar = destination.as_os_str().to_owned();
        sidecar.push(suffix);
        let _ = std::fs::remove_file(Path::new(&sidecar));
    }
}

fn snapshot_sidecar_paths(destination: &Path) -> Vec<std::path::PathBuf> {
    ["-wal", "-shm", "-journal"]
        .iter()
        .map(|suffix| {
            let mut sidecar = destination.as_os_str().to_owned();
            sidecar.push(suffix);
            Path::new(&sidecar).to_path_buf()
        })
        .collect()
}

/// First pre-existing snapshot sidecar, if any. `symlink_metadata` also
/// catches dangling symlinks, which a cleanup pass must never follow into
/// deleting a bystander file.
fn existing_snapshot_sidecar(destination: &Path) -> Option<std::path::PathBuf> {
    snapshot_sidecar_paths(destination)
        .into_iter()
        .find(|sidecar| sidecar.symlink_metadata().is_ok())
}

fn snapshot_already_exists(message: &str) -> RuntimeErrorPayload {
    with_path(
        RuntimeErrorPayload::new("already-exists", message),
        "/destinationPath",
    )
}

/// Bounded online-backup loop. `run_to_completion` with a zero pause spins
/// forever on Busy/Locked; here Busy/Locked steps retry a bounded number of
/// times within a bounded window, while progress (`More`) resets the
/// budget because the copy is advancing.
fn run_backup_to_completion(backup: &rusqlite::backup::Backup) -> RuntimeResult<()> {
    use rusqlite::backup::StepResult;
    const MAX_BUSY_RETRIES: u32 = 200;
    const BUSY_WINDOW: Duration = Duration::from_secs(5);
    let mut busy_retries: u32 = 0;
    let mut busy_deadline: Option<std::time::Instant> = None;
    loop {
        match backup.step(100).map_err(adapter_error)? {
            StepResult::Done => return Ok(()),
            StepResult::More => {
                busy_retries = 0;
                busy_deadline = None;
            }
            StepResult::Busy | StepResult::Locked => {
                let deadline =
                    busy_deadline.get_or_insert_with(|| std::time::Instant::now() + BUSY_WINDOW);
                busy_retries += 1;
                if busy_retries > MAX_BUSY_RETRIES || std::time::Instant::now() > *deadline {
                    return Err(RuntimeErrorPayload::new(
                        "adapter-error",
                        "Snapshot backup is busy; destination or source is locked",
                    ));
                }
                std::thread::sleep(Duration::from_millis(10));
            }
            _ => {
                return Err(RuntimeErrorPayload::new(
                    "adapter-error",
                    "Snapshot backup step failed",
                ));
            }
        }
    }
}

/// Writes one consistent SQLite snapshot (including committed WAL pages,
/// via the SQLite online-backup API) to a destination that must not exist
/// yet, with no pre-existing `-wal`/`-shm`/`-journal` sidecars either
/// (those may belong to a live database and are never deleted). The file
/// is created exclusively up front; any failure after creation removes
/// only files this call created, so a previous file is never overwritten
/// or partially replaced. Backup Busy/Locked steps retry with a bounded
/// budget instead of spinning.
pub fn write_snapshot(
    service: &RustRuntimeService,
    destination_path: &str,
    max_bytes: &str,
) -> RuntimeResult<()> {
    let maximum = parse_non_negative_int64(max_bytes, "maxBytes")?;
    let destination = Path::new(destination_path);
    let conn = service.connection();

    let identity: Option<(String, i64)> = conn
        .query_row(
            "SELECT file_id, revision FROM eidos__meta WHERE singleton = 1",
            [],
            |row| Ok((row.get::<_, String>(0)?, row.get::<_, i64>(1)?)),
        )
        .optional()
        .map_err(adapter_error)?;
    if identity.is_none() {
        return Err(RuntimeErrorPayload::new(
            "corrupt-file",
            "Missing Eidos File identity",
        ));
    }

    let page_count: i64 = conn
        .query_row("PRAGMA page_count", [], |row| row.get(0))
        .map_err(adapter_error)?;
    let page_size: i64 = conn
        .query_row("PRAGMA page_size", [], |row| row.get(0))
        .map_err(adapter_error)?;
    let estimated = (page_count as i128) * (page_size as i128);
    if estimated < 0 || estimated as u64 > maximum {
        return Err(RuntimeErrorPayload::new(
            "resource-limit",
            "Database snapshot exceeds maxBytes",
        ));
    }

    // A pre-existing sidecar may belong to a live database at the
    // destination path; refuse before touching anything so cleanup can
    // never delete files we did not create.
    if existing_snapshot_sidecar(destination).is_some() {
        return Err(snapshot_already_exists(
            "Snapshot destination sidecar already exists",
        ));
    }

    let created = OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(destination);
    match created {
        Ok(file) => drop(file),
        Err(error) if error.kind() == std::io::ErrorKind::AlreadyExists => {
            return Err(snapshot_already_exists(
                "Snapshot destination already exists",
            ));
        }
        Err(error) => {
            return Err(RuntimeErrorPayload::new(
                "adapter-error",
                format!("Create snapshot destination: {error}"),
            ));
        }
    }

    // Re-check after claiming the destination: a sidecar that appeared in
    // the race window is not ours. Remove only the placeholder we created.
    if existing_snapshot_sidecar(destination).is_some() {
        let _ = std::fs::remove_file(destination);
        return Err(snapshot_already_exists(
            "Snapshot destination sidecar already exists",
        ));
    }

    // Opening the destination ourselves is the point of no return for
    // sidecar ownership: failures before this remove only the placeholder
    // created above; failures after it may also remove sidecars the
    // backup created. The pre-checks above guarantee none pre-existed.
    let dst = Connection::open_with_flags(
        destination,
        OpenFlags::SQLITE_OPEN_READ_WRITE
            | OpenFlags::SQLITE_OPEN_CREATE
            | OpenFlags::SQLITE_OPEN_NO_MUTEX,
    )
    .map_err(adapter_error);
    let mut dst = match dst {
        Ok(dst) => dst,
        Err(error) => {
            let _ = std::fs::remove_file(destination);
            return Err(error);
        }
    };
    let result = (move || -> RuntimeResult<()> {
        {
            let backup = rusqlite::backup::Backup::new(conn, &mut dst).map_err(adapter_error)?;
            run_backup_to_completion(&backup)?;
        }
        drop(dst);

        let length = std::fs::metadata(destination)
            .map_err(|error| {
                RuntimeErrorPayload::new(
                    "adapter-error",
                    format!("Stat snapshot destination: {error}"),
                )
            })?
            .len();
        if length > maximum {
            return Err(RuntimeErrorPayload::new(
                "resource-limit",
                "Database snapshot exceeds maxBytes",
            ));
        }
        let file = OpenOptions::new()
            .read(true)
            .write(true)
            .open(destination)
            .map_err(|error| {
                RuntimeErrorPayload::new(
                    "adapter-error",
                    format!("Open snapshot destination: {error}"),
                )
            })?;
        file.sync_all().map_err(|error| {
            RuntimeErrorPayload::new(
                "adapter-error",
                format!("Sync snapshot destination: {error}"),
            )
        })
    })();

    match result {
        Ok(()) => Ok(()),
        Err(error) => {
            remove_snapshot_sidecars(destination);
            Err(error)
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn created_service() -> (tempfile::TempDir, RustRuntimeService) {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("host-bridge.eidos");
        let service = RustRuntimeService::create(&path, "Host Bridge").unwrap();
        (dir, service)
    }

    fn insert_feature(service: &RustRuntimeService, name: &str, version: &str, required: i64) {
        service
            .connection()
            .execute(
                "INSERT INTO eidos__features (name, version, required, config_json) VALUES (?1, ?2, ?3, '{}')",
                rusqlite::params![name, version, required],
            )
            .unwrap();
    }

    #[test]
    fn declared_vtabs_lists_stored_vtab_features() {
        let (_dir, mut service) = created_service();
        insert_feature(&service, "vtab:fs_meta", "1.0.0", 1);
        insert_feature(&service, "vtab:other", "2.0.0", 0);
        insert_feature(&service, "eidos:calendar-query", "2", 1);
        let raw = invoke_host_call(&mut service, "declaredVtabs", "{}").unwrap();
        let parsed: JsonValue = serde_json::from_str(&raw).unwrap();
        assert_eq!(
            parsed,
            serde_json::json!([
                { "name": "vtab:fs_meta", "required": 1 },
                { "name": "vtab:other", "required": 0 },
            ])
        );
    }

    #[test]
    fn validate_lite_connection_accepts_ordinary_file() {
        let (_dir, service) = created_service();
        validate_lite_connection(service.connection(), ValidationLevel::Structural).unwrap();
    }

    #[test]
    fn validate_lite_connection_rejects_unloaded_or_unknown_required_vtabs() {
        let (_dir, service) = created_service();
        // fs_meta metadata alone is not enough: the extension is not loaded
        // on this connection, so the required feature must still fail.
        insert_feature(&service, "vtab:fs_meta", "1.0.0", 1);
        let error = validate_lite_connection(service.connection(), ValidationLevel::Structural)
            .unwrap_err();
        assert_eq!(error.code, "corrupt-file");
        assert!(
            error.message.contains("vtab:fs_meta@1.0.0"),
            "{}",
            error.message
        );
    }

    #[test]
    fn forged_virtual_marking_does_not_exempt_physical_checks() {
        let (_dir, service) = created_service();
        let conn = service.connection();
        // An ordinary STRICT table whose settings forge a vtabModule marker
        // must not be treated as an evidenced virtual table, even if the
        // named module were loaded: its sqlite_schema declaration is not
        // CREATE VIRTUAL TABLE ... USING fs_meta.
        conn.execute_batch(
            "CREATE TABLE \"Forged\" (\"_id\" TEXT PRIMARY KEY) STRICT, WITHOUT ROWID;",
        )
        .unwrap();
        let table = TableMeta {
            id: generate_uuidv7(),
            name: "Forged".to_string(),
            physical_name: "Forged".to_string(),
            label_field_id: generate_uuidv7(),
            position: 0,
            settings_json: "{\"vtabModule\":\"fs_meta\"}".to_string(),
            created_at: String::new(),
            updated_at: String::new(),
        };
        let supported: HashSet<String> = ["fs_meta".to_string()].into_iter().collect();
        let ids = evidenced_virtual_table_ids(conn, std::slice::from_ref(&table), &supported);
        assert!(!ids.contains(&table.id));
        let unloaded: HashSet<String> = HashSet::new();
        let ids = evidenced_virtual_table_ids(conn, std::slice::from_ref(&table), &unloaded);
        assert!(!ids.contains(&table.id));
    }

    #[test]
    fn fs_meta_space_column_requires_full_evidence() {
        let table_settings = r#"{"vtabModule":"fs_meta","vtabConfig":{"root":".."}}"#;
        let field_settings = r#"{"isSystem":true}"#;
        let declaration = "CREATE VIRTUAL TABLE \"Files\" USING fs_meta(root='..')";
        let loaded: HashSet<String> = ["fs_meta".to_string()].into_iter().collect();
        assert!(fs_meta_space_file_column(
            table_settings,
            field_settings,
            "file",
            Some(declaration),
            &loaded,
        ));
        // Module not loaded/supported on this connection: no exemption.
        assert!(!fs_meta_space_file_column(
            table_settings,
            field_settings,
            "file",
            Some(declaration),
            &HashSet::new(),
        ));
        // Local catalog (root ".") stores ordinary database-relative URIs.
        assert!(!fs_meta_space_file_column(
            r#"{"vtabModule":"fs_meta","vtabConfig":{"root":"."}}"#,
            field_settings,
            "file",
            Some(declaration),
            &loaded,
        ));
        // Non-system or wrongly named column: ordinary validation applies.
        assert!(!fs_meta_space_file_column(
            table_settings,
            r#"{}"#,
            "file",
            Some(declaration),
            &loaded,
        ));
        assert!(!fs_meta_space_file_column(
            table_settings,
            field_settings,
            "attachment",
            Some(declaration),
            &loaded,
        ));
        // Forged settings on an ordinary table: declaration is not virtual.
        assert!(!fs_meta_space_file_column(
            table_settings,
            field_settings,
            "file",
            Some("CREATE TABLE \"Files\" (\"file\" TEXT) STRICT, WITHOUT ROWID"),
            &loaded,
        ));
    }

    #[test]
    fn space_catalog_file_value_rebases_and_still_validates() {
        let field = file_field();
        let entry = serde_json::json!([{
            "id": "0198c72d-82b5-7968-b163-98be4b7477df",
            "name": "one.png",
            "mediaType": "image/png",
            "size": "9",
            "uri": "../one.png",
        }]);
        let rebased = space_catalog_file_value(&entry.to_string(), &field).unwrap();
        assert_eq!(rebased[0]["uri"], "one.png");
        // Missing ../ prefix in a Space catalog column is still an error.
        let unprefixed = serde_json::json!([{
            "id": "0198c72d-82b5-7968-b163-98be4b7477df",
            "name": "one.png",
            "mediaType": "image/png",
            "size": "9",
            "uri": "one.png",
        }]);
        let error = space_catalog_file_value(&unprefixed.to_string(), &field).unwrap_err();
        assert_eq!(error.code, "corrupt-file");
        // Rebasing does not bypass §8.3 entry validation.
        let invalid_media = serde_json::json!([{
            "id": "0198c72d-82b5-7968-b163-98be4b7477df",
            "name": "one.png",
            "mediaType": "not a media type",
            "size": "9",
            "uri": "../one.png",
        }]);
        let error = space_catalog_file_value(&invalid_media.to_string(), &field).unwrap_err();
        assert_eq!(error.code, "corrupt-file");
    }

    #[test]
    fn snapshot_writes_once_and_refuses_overwrite() {
        let (dir, service) = created_service();
        let destination = dir.path().join("snapshot.eidos");
        write_snapshot(&service, destination.to_str().unwrap(), "1073741824").unwrap();
        let bytes = std::fs::read(&destination).unwrap();
        assert!(bytes.starts_with(b"SQLite format 3\0"));

        let error =
            write_snapshot(&service, destination.to_str().unwrap(), "1073741824").unwrap_err();
        assert_eq!(error.code, "already-exists");
        assert_eq!(std::fs::read(&destination).unwrap(), bytes);
    }

    #[test]
    fn snapshot_refuses_preexisting_sidecars_without_touching_them() {
        let (dir, service) = created_service();
        for suffix in ["-wal", "-shm", "-journal"] {
            let destination = dir.path().join(format!("guarded{suffix}.eidos"));
            let mut sidecar = destination.as_os_str().to_owned();
            sidecar.push(suffix);
            let sidecar = Path::new(&sidecar).to_path_buf();
            std::fs::write(&sidecar, b"do-not-delete").unwrap();

            let error =
                write_snapshot(&service, destination.to_str().unwrap(), "1073741824").unwrap_err();
            assert_eq!(error.code, "already-exists", "{suffix}");
            assert!(!destination.exists(), "{suffix}");
            assert_eq!(
                std::fs::read(&sidecar).unwrap(),
                b"do-not-delete",
                "{suffix}"
            );
        }
    }

    #[test]
    fn snapshot_busy_source_fails_bounded_and_cleans_up() {
        let (dir, service) = created_service();
        let source_path = dir.path().join("host-bridge.eidos");
        let locker = Connection::open(&source_path).unwrap();
        locker
            .execute_batch(
                "BEGIN EXCLUSIVE; UPDATE eidos__meta SET title = title WHERE singleton = 1;",
            )
            .unwrap();

        let destination = dir.path().join("busy-snapshot.eidos");
        let started = std::time::Instant::now();
        let error =
            write_snapshot(&service, destination.to_str().unwrap(), "1073741824").unwrap_err();
        let elapsed = started.elapsed();

        locker.execute_batch("ROLLBACK;").unwrap();
        assert_eq!(error.code, "adapter-error");
        assert!(
            error.message.contains("busy") || error.message.contains("locked"),
            "{}",
            error.message
        );
        assert!(
            elapsed < Duration::from_secs(30),
            "busy snapshot must fail bounded, took {elapsed:?}"
        );
        assert!(!destination.exists());
    }
}
