//! Native Lite metadata operations replacing the JS-only paths in
//! `explorer-eidos-summary.ts` and `fs-meta-file.ts`.
//!
//! Host adapters (Lite) resolve the `fs_meta` SQLite extension through
//! `vtab-resolver` and pass only that absolute path in; this module validates
//! the path (absolute, canonical, regular file) before any `load_extension`
//! call, re-checks the portable-capability probe natively, and then reuses
//! `RustRuntimeService` / `eidos-file-core` instead of constructing a JS
//! Runtime. Reads are read-only; writes run in one IMMEDIATE transaction with
//! exactly one atomic revision increment when anything changes.

use std::path::{Path, PathBuf};

use eidos_file_core::ddl;
use eidos_file_core::error::EidosError;
use eidos_file_core::id::generate_uuidv7;
use eidos_file_core::jcs;
use eidos_file_core::model::{load_file_meta, load_tables};
use eidos_file_core::naming::{assert_display_name, assert_table_name, quote_identifier};
use eidos_file_core::time::now_instant;
use eidos_file_core::validate::ValidationLevel;
use rusqlite::{Connection, OptionalExtension, params};
use serde::{Deserialize, Serialize};
use serde_json::{Value as JsonValue, json};
use sha2::{Digest, Sha256};

use crate::contract::{RuntimeErrorPayload, RuntimeResult};
use crate::service::RustRuntimeService;

/// Explorer preview size ceiling from the former JS implementation: files
/// larger than 16 MiB stay metadata-only.
const EXPLORER_COUNT_MAX_FILE_BYTES: u64 = 16 * 1024 * 1024;
/// Explorer preview table ceiling from the former JS implementation.
const EXPLORER_COUNT_MAX_TABLES: usize = 32;
const EXPLORER_TABLE_NAMES_MAX: usize = 3;
const EXPLORER_TABLE_NAME_UTF16_UNITS_MAX: usize = 100;
const SQLITE_HEADER: &[u8] = b"SQLite format 3\0";

fn invalid_request(message: impl Into<String>) -> RuntimeErrorPayload {
    RuntimeErrorPayload::new("invalid-request", message)
}

fn sql_error(err: rusqlite::Error) -> RuntimeErrorPayload {
    RuntimeErrorPayload::new("adapter-error", err.to_string())
}

fn from_core(err: EidosError) -> RuntimeErrorPayload {
    RuntimeErrorPayload::from_core(err)
}

/// Validates a host-resolved extension path before loading it: must be
/// absolute, must canonicalize (resolving symlinks), and must be a regular
/// file. The host resolver remains the trust boundary for *which* paths are
/// candidates; native code never searches the filesystem itself.
fn validate_extension_path(ext_path: &Path) -> RuntimeResult<PathBuf> {
    if !ext_path.is_absolute() {
        return Err(invalid_request(
            "Virtual table extension path must be absolute",
        ));
    }
    let canonical =
        std::fs::canonicalize(ext_path).map_err(|err| invalid_request(err.to_string()))?;
    let metadata = std::fs::metadata(&canonical).map_err(|err| invalid_request(err.to_string()))?;
    if !metadata.is_file() {
        return Err(invalid_request(
            "Virtual table extension path must be a regular file",
        ));
    }
    Ok(canonical)
}

fn load_extension(conn: &Connection, canonical_ext_path: &Path) -> RuntimeResult<()> {
    unsafe {
        conn.load_extension_enable().map_err(sql_error)?;
        let result = conn.load_extension(canonical_ext_path, None::<&str>);
        let _ = conn.load_extension_disable();
        result.map_err(sql_error)?;
    }
    Ok(())
}

/// Native equivalent of the JS `assertPortableFsMeta` probe.
fn assert_portable_fs_meta(conn: &Connection) -> RuntimeResult<()> {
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
                supported
                    .as_array()
                    .is_some_and(|items| items.iter().any(|item| item.as_str() == Some(capability)))
            }))
    };
    match probe() {
        Ok(true) => Ok(()),
        _ => Err(RuntimeErrorPayload::new(
            "unsupported-feature",
            "The fs_meta extension is too old. Reinstall Lite with its bundled Hexis 0.8.0 extension.",
        )),
    }
}

fn has_sqlite_header(path: &Path) -> bool {
    use std::io::Read;
    let Ok(mut file) = std::fs::File::open(path) else {
        return false;
    };
    let mut header = [0u8; 16];
    file.read_exact(&mut header).is_ok() && header == SQLITE_HEADER
}

/// Truncates to at most `max_units` UTF-16 code units, matching the former
/// JS `String.slice(0, 100)` semantics for BMP text.
fn truncate_utf16_units(text: &str, max_units: usize) -> String {
    let mut units = 0usize;
    let mut out = String::new();
    for ch in text.chars() {
        let width = ch.len_utf16();
        if units + width > max_units {
            break;
        }
        units += width;
        out.push(ch);
    }
    out
}

fn is_virtual_table_sql(sql: &str) -> bool {
    let mut tokens = sql.split_whitespace();
    let is = |token: Option<&str>, expected: &str| {
        token.is_some_and(|value| value.eq_ignore_ascii_case(expected))
    };
    is(tokens.next(), "CREATE") && is(tokens.next(), "VIRTUAL") && is(tokens.next(), "TABLE")
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ExplorerSummary {
    pub table_names: Vec<String>,
    pub table_count: usize,
    pub record_count: Option<i64>,
}

/// Loads the declared `fs_meta` extension through the validated host path
/// when the file requires it. Mirrors the JS `loadDeclaredVTabExtensions`
/// behaviour for the single supported module: a required unknown `vtab:*`
/// feature fails, an optional one is skipped.
fn load_declared_fs_meta(
    service: &RustRuntimeService,
    fs_meta_extension: Option<&Path>,
) -> RuntimeResult<()> {
    let conn = service.connection();
    let has_features = conn
        .query_row(
            "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'eidos__features'",
            [],
            |row| row.get::<_, i64>(0),
        )
        .optional()
        .map_err(sql_error)?
        .is_some();
    if !has_features {
        return Ok(());
    }
    let mut stmt = conn
        .prepare("SELECT name, required FROM eidos__features WHERE name LIKE 'vtab:%'")
        .map_err(sql_error)?;
    let rows = stmt
        .query_map([], |row| {
            Ok((row.get::<_, String>(0)?, row.get::<_, i64>(1)?))
        })
        .map_err(sql_error)?;
    let mut declared: Vec<(String, i64)> = Vec::new();
    for row in rows {
        declared.push(row.map_err(sql_error)?);
    }
    drop(stmt);
    for (name, required) in declared {
        let module = name.strip_prefix("vtab:").unwrap_or(&name);
        if module == "fs_meta" {
            let Some(ext_path) = fs_meta_extension else {
                if required == 1 {
                    return Err(RuntimeErrorPayload::new(
                        "unsupported-feature",
                        "Required virtual table extension is unavailable: fs_meta",
                    ));
                }
                continue;
            };
            let canonical = validate_extension_path(ext_path)?;
            service.load_extension(&canonical)?;
            assert_portable_fs_meta(service.connection())?;
        } else if required == 1 {
            return Err(RuntimeErrorPayload::new(
                "unsupported-feature",
                format!("Required virtual table extension is unavailable: {module}"),
            ));
        }
    }
    Ok(())
}

/// Reads canonical metadata and (within the former JS thresholds) row counts
/// for the explorer preview. Opens the file read-only through the native
/// Runtime service, validates structurally, and never mutates bytes.
pub fn inspect_explorer_summary(
    file_path: &Path,
    fs_meta_extension: Option<&Path>,
) -> RuntimeResult<ExplorerSummary> {
    if !file_path.is_absolute()
        || !file_path
            .extension()
            .is_some_and(|ext| ext.eq_ignore_ascii_case("eidos"))
        || !has_sqlite_header(file_path)
    {
        return Err(invalid_request("Invalid Eidos File summary path"));
    }
    let file_size = std::fs::metadata(file_path)
        .map_err(|err| invalid_request(err.to_string()))?
        .len();
    let mut service = RustRuntimeService::open(file_path, true)?;
    load_declared_fs_meta(&service, fs_meta_extension)?;
    crate::host_bridge::validate_lite_connection(service.connection(), ValidationLevel::Structural)
        .map_err(|_| RuntimeErrorPayload::new("invalid-schema", "Invalid Eidos File"))?;
    let meta = load_file_meta(service.connection()).map_err(from_core)?;
    let tables = load_tables(service.connection()).map_err(from_core)?;
    let mut ordered = tables.clone();
    ordered.sort_by_key(|table| meta.default_table_id.as_deref() != Some(table.id.as_str()));
    let has_virtual = tables.iter().any(|table| {
        let sql: Option<String> = service
            .connection()
            .query_row(
                "SELECT sql FROM sqlite_schema WHERE name = ?",
                params![table.physical_name],
                |row| row.get(0),
            )
            .optional()
            .ok()
            .flatten();
        sql.as_deref().is_some_and(is_virtual_table_sql)
    });
    let record_count = if file_size <= EXPLORER_COUNT_MAX_FILE_BYTES
        && tables.len() <= EXPLORER_COUNT_MAX_TABLES
        && !has_virtual
    {
        (|| -> RuntimeResult<i64> {
            let mut total: i64 = 0;
            for table in &tables {
                let sql = format!(
                    "SELECT COUNT(*) FROM {}",
                    quote_identifier(&table.physical_name).map_err(from_core)?
                );
                let count: i64 = service
                    .connection()
                    .query_row(&sql, [], |row| row.get(0))
                    .map_err(sql_error)?;
                total = total.checked_add(count).ok_or_else(|| {
                    RuntimeErrorPayload::new("resource-limit", "Record count overflow")
                })?;
            }
            Ok(total)
        })()
        .ok()
    } else {
        None
    };
    let _ = service.close();
    Ok(ExplorerSummary {
        table_names: ordered
            .iter()
            .take(EXPLORER_TABLE_NAMES_MAX)
            .map(|table| truncate_utf16_units(&table.name, EXPLORER_TABLE_NAME_UTF16_UNITS_MAX))
            .collect(),
        table_count: tables.len(),
        record_count,
    })
}

#[derive(Debug, Clone, PartialEq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FsMetaCustomField {
    pub name: String,
    #[serde(default)]
    pub storage_key: Option<String>,
    #[serde(rename = "type")]
    pub field_type: String,
    #[serde(default)]
    pub settings: Option<JsonValue>,
}

/// Request document for [`create_fs_meta_eidos_file`]. Path derivation
/// (`root` relative to the file, cached-index detection) stays in the JS
/// host adapter; everything that touches SQLite happens natively here.
#[derive(Debug, Clone, PartialEq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CreateFsMetaRequest {
    pub title: String,
    pub table_name: String,
    pub root: String,
    pub namespace: String,
    #[serde(default)]
    pub ignore: Vec<String>,
    #[serde(default)]
    pub custom_fields: Vec<FsMetaCustomField>,
    #[serde(default)]
    pub cached: bool,
}

fn canonical_json(value: &JsonValue) -> RuntimeResult<String> {
    jcs::to_jcs(value).map_err(from_core)
}

fn sql_string_literal(value: &str) -> String {
    format!("'{}'", value.replace('\'', "''"))
}

fn read_only_system_settings() -> RuntimeResult<String> {
    canonical_json(&json!({
        "isSystem": true,
        "readOnly": true,
        "writable": false,
    }))
}

/// The `is_dir` system field id shared by independently upgraded copies of
/// a Space (stable SHA-256 derivation from the former JS implementation).
fn fs_meta_directory_field_id(table_id: &str) -> String {
    let digest = Sha256::digest(format!("fs_meta:is_dir:{table_id}").as_bytes());
    let hash: String = digest.iter().map(|byte| format!("{byte:02x}")).collect();
    let prefix: String = table_id.chars().take(14).collect();
    format!(
        "{}7{}-8{}-{}",
        prefix,
        &hash[0..3],
        &hash[3..6],
        &hash[6..18]
    )
}

fn register_fs_meta_directory_field(
    conn: &Connection,
    table_id: &str,
    created_at: &str,
    position: i64,
) -> RuntimeResult<()> {
    conn.execute(
        "INSERT INTO eidos__fields
          (id, table_id, name, physical_name, type, nullable, position, settings_json, created_at, updated_at)
          VALUES (?, ?, 'is_dir', 'is_dir', 'checkbox', 0, ?, ?, ?, ?)",
        params![
            fs_meta_directory_field_id(table_id),
            table_id,
            position,
            read_only_system_settings()?,
            created_at,
            created_at,
        ],
    )
    .map_err(sql_error)?;
    Ok(())
}

const DEFAULT_EXTENSION_OPTIONS: &[(&str, &str)] = &[
    ("png", "green"),
    ("jpg", "green"),
    ("jpeg", "green"),
    ("gif", "green"),
    ("svg", "purple"),
    ("webp", "green"),
    ("ico", "green"),
    ("md", "blue"),
    ("markdown", "blue"),
    ("txt", "gray"),
    ("pdf", "red"),
    ("doc", "blue"),
    ("docx", "blue"),
    ("xls", "green"),
    ("xlsx", "green"),
    ("csv", "green"),
    ("js", "yellow"),
    ("ts", "blue"),
    ("jsx", "cyan"),
    ("tsx", "cyan"),
    ("json", "yellow"),
    ("html", "orange"),
    ("css", "purple"),
    ("py", "blue"),
    ("rs", "orange"),
    ("sql", "pink"),
    ("mp3", "purple"),
    ("wav", "purple"),
    ("mp4", "orange"),
    ("mov", "orange"),
    ("zip", "brown"),
    ("tar", "brown"),
    ("gz", "brown"),
    ("eidos", "blue"),
];

/// Creates an `.eidos` file backed by the `fs_meta` virtual table, with full
/// Eidos File Format 1.0 metadata, mirroring the former JS
/// `createFsMetaEidosFile` at the schema level. A pre-existing non-empty
/// file is refused; any failure removes the file this call created so no
/// partial catalog is left behind.
pub fn create_fs_meta_eidos_file(
    file_path: &Path,
    extension_path: &Path,
    request: &CreateFsMetaRequest,
) -> RuntimeResult<()> {
    assert_table_name(&request.table_name).map_err(from_core)?;
    assert_display_name(&request.namespace, "Namespace").map_err(from_core)?;
    if request.root.is_empty() {
        return Err(invalid_request("fs_meta root must not be empty"));
    }
    for field in &request.custom_fields {
        assert_display_name(&field.name, "Field name").map_err(from_core)?;
        if !matches!(
            field.field_type.as_str(),
            "text" | "integer" | "select" | "multi-select"
        ) {
            return Err(invalid_request(format!(
                "Unsupported fs_meta custom field type: {}",
                field.field_type
            )));
        }
    }
    let canonical_ext = validate_extension_path(extension_path)?;
    match std::fs::metadata(file_path) {
        Ok(metadata) if metadata.len() > 0 => {
            return Err(RuntimeErrorPayload::from_core(EidosError::AlreadyExists(
                format!(
                    "refusing to overwrite existing file {}",
                    file_path.display()
                ),
            )));
        }
        Ok(_) => {
            std::fs::remove_file(file_path).map_err(|err| invalid_request(err.to_string()))?;
        }
        Err(err) if err.kind() == std::io::ErrorKind::NotFound => {}
        Err(err) => return Err(invalid_request(err.to_string())),
    }
    let create = || -> RuntimeResult<()> {
        ddl::create_eidos_file(file_path, Some(&request.title)).map_err(from_core)?;
        let conn = Connection::open(file_path).map_err(sql_error)?;
        ddl::configure_connection(&conn).map_err(from_core)?;
        load_extension(&conn, &canonical_ext)?;
        assert_portable_fs_meta(&conn)?;
        let feature_config = canonical_json(&json!({
            "module": "fs_meta",
            "root": request.root,
            "namespace": request.namespace,
        }))?;
        conn.execute(
            "INSERT INTO eidos__features (name, version, required, config_json)
             VALUES ('vtab:fs_meta', '1.0.0', 1, ?)",
            params![feature_config],
        )
        .map_err(sql_error)?;
        let mut fields_json = String::from("[");
        for (index, field) in request.custom_fields.iter().enumerate() {
            if index > 0 {
                fields_json.push(',');
            }
            let sql_type = if field.field_type == "integer" {
                "INTEGER"
            } else {
                "TEXT"
            };
            let storage_key = field.storage_key.as_deref().unwrap_or(&field.name);
            fields_json.push_str(&format!(
                "{{\"name\":{},\"type\":{},\"key\":{}}}",
                serde_json::to_string(&field.name).map_err(|e| invalid_request(e.to_string()))?,
                serde_json::to_string(sql_type).map_err(|e| invalid_request(e.to_string()))?,
                serde_json::to_string(storage_key).map_err(|e| invalid_request(e.to_string()))?,
            ));
        }
        fields_json.push(']');
        let mut create_sql = format!(
            "CREATE VIRTUAL TABLE {} USING fs_meta(root = {}, namespace = {}, fields = {}",
            quote_identifier(&request.table_name).map_err(from_core)?,
            sql_string_literal(&request.root),
            sql_string_literal(&request.namespace),
            sql_string_literal(&fields_json),
        );
        if !request.ignore.is_empty() {
            create_sql.push_str(&format!(
                ", ignore = {}",
                sql_string_literal(&request.ignore.join(","))
            ));
        }
        if request.cached {
            create_sql.push_str(", index='cached'");
        }
        create_sql.push_str(");");
        conn.execute_batch(&create_sql).map_err(sql_error)?;
        let table_id = generate_uuidv7();
        let now = now_instant();
        let id_field_id = generate_uuidv7();
        let name_field_id = generate_uuidv7();
        let path_field_id = generate_uuidv7();
        let ext_field_id = generate_uuidv7();
        let size_field_id = generate_uuidv7();
        let mimetype_field_id = generate_uuidv7();
        let created_field_id = generate_uuidv7();
        let updated_field_id = generate_uuidv7();
        let file_field_id = generate_uuidv7();
        let custom_field_ids: Vec<String> = request
            .custom_fields
            .iter()
            .map(|_| generate_uuidv7())
            .collect();
        let table_view_id = generate_uuidv7();
        let gallery_view_id = generate_uuidv7();
        conn.execute_batch("BEGIN IMMEDIATE").map_err(sql_error)?;
        let install = || -> RuntimeResult<()> {
            let table_settings = canonical_json(&json!({
                "tableType": "virtual",
                "vtabModule": "fs_meta",
                "capabilities": {
                    "insert": false,
                    "delete": false,
                    "update": true,
                    "alterSchema": true,
                },
                "vtabConfig": {
                    "root": request.root,
                    "namespace": request.namespace,
                },
            }))?;
            conn.execute(
                "INSERT INTO eidos__tables (id, name, physical_name, label_field_id, position, settings_json, created_at, updated_at)
                 VALUES (?, ?, ?, ?, 1, ?, ?, ?)",
                params![
                    table_id,
                    request.table_name,
                    request.table_name,
                    name_field_id,
                    table_settings,
                    now,
                    now,
                ],
            )
            .map_err(sql_error)?;
            let extension_options: Vec<JsonValue> = DEFAULT_EXTENSION_OPTIONS
                .iter()
                .map(|(name, color)| json!({"name": name, "color": color}))
                .collect();
            let system_settings = read_only_system_settings()?;
            let select_system_settings = canonical_json(&json!({
                "isSystem": true,
                "readOnly": true,
                "writable": false,
                "options": extension_options,
            }))?;
            type FieldInsertRow = (
                String,
                String,
                String,
                String,
                Option<String>,
                i64,
                i64,
                String,
            );
            let mut all_fields: Vec<FieldInsertRow> = vec![
                (
                    id_field_id.clone(),
                    "_id".into(),
                    "_id".into(),
                    "text".into(),
                    Some("row-id".into()),
                    0,
                    -4,
                    system_settings.clone(),
                ),
                (
                    created_field_id.clone(),
                    "_created_at".into(),
                    "_created_at".into(),
                    "datetime".into(),
                    Some("created-time".into()),
                    0,
                    -3,
                    system_settings.clone(),
                ),
                (
                    updated_field_id.clone(),
                    "_updated_at".into(),
                    "_updated_at".into(),
                    "datetime".into(),
                    Some("updated-time".into()),
                    0,
                    -2,
                    system_settings.clone(),
                ),
                (
                    name_field_id.clone(),
                    "name".into(),
                    "name".into(),
                    "text".into(),
                    None,
                    0,
                    0,
                    system_settings.clone(),
                ),
                (
                    path_field_id.clone(),
                    "path".into(),
                    "path".into(),
                    "text".into(),
                    None,
                    0,
                    1,
                    system_settings.clone(),
                ),
                (
                    ext_field_id.clone(),
                    "extension".into(),
                    "extension".into(),
                    "select".into(),
                    None,
                    1,
                    3,
                    select_system_settings,
                ),
                (
                    size_field_id.clone(),
                    "size".into(),
                    "size".into(),
                    "integer".into(),
                    None,
                    1,
                    4,
                    system_settings.clone(),
                ),
                (
                    mimetype_field_id.clone(),
                    "mimetype".into(),
                    "mimetype".into(),
                    "text".into(),
                    None,
                    1,
                    5,
                    system_settings.clone(),
                ),
                (
                    file_field_id.clone(),
                    "file".into(),
                    "file".into(),
                    "file".into(),
                    None,
                    0,
                    6,
                    system_settings.clone(),
                ),
            ];
            for (index, field) in request.custom_fields.iter().enumerate() {
                let mut settings = serde_json::Map::new();
                if matches!(field.field_type.as_str(), "multi-select" | "select") {
                    settings.insert("options".into(), json!([]));
                } else if field.name == "rating" {
                    settings.insert("control".into(), json!("rating"));
                    settings.insert(
                        "display".into(),
                        json!({"kind": "rating", "min": 0, "max": 5}),
                    );
                }
                if let Some(extra) = &field.settings {
                    let Some(extra_obj) = extra.as_object() else {
                        return Err(invalid_request(
                            "fs_meta custom field settings must be a JSON object",
                        ));
                    };
                    for (key, value) in extra_obj {
                        settings.insert(key.clone(), value.clone());
                    }
                }
                let storage_key = field.storage_key.as_deref().unwrap_or(&field.name);
                settings.insert("vtabStorageKey".into(), json!(storage_key));
                let is_non_null = field.field_type == "multi-select";
                all_fields.push((
                    custom_field_ids[index].clone(),
                    field.name.clone(),
                    field.name.clone(),
                    field.field_type.clone(),
                    None,
                    i64::from(!is_non_null),
                    7 + index as i64,
                    canonical_json(&JsonValue::Object(settings))?,
                ));
            }
            for (id, name, physical, kind, role, nullable, position, settings) in &all_fields {
                conn.execute(
                    "INSERT INTO eidos__fields (id, table_id, name, physical_name, type, system_role, nullable, position, settings_json, created_at, updated_at)
                     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
                    params![
                        id,
                        table_id,
                        name,
                        physical,
                        kind,
                        role,
                        nullable,
                        position,
                        settings,
                        now,
                        now,
                    ],
                )
                .map_err(sql_error)?;
            }
            register_fs_meta_directory_field(&conn, &table_id, &now, 2)?;
            conn.execute(
                "INSERT INTO eidos__views (id, table_id, name, type, position, created_at, updated_at)
                 VALUES (?, ?, 'All Files', 'grid', 1, ?, ?)",
                params![table_view_id, table_id, now, now],
            )
            .map_err(sql_error)?;
            let gallery_layout = canonical_json(&json!({
                "coverField": file_field_id,
                "coverFit": "contain",
            }))?;
            conn.execute(
                "INSERT INTO eidos__views (id, table_id, name, type, layout_json, position, created_at, updated_at)
                 VALUES (?, ?, 'Gallery', 'gallery', ?, 2, ?, ?)",
                params![gallery_view_id, table_id, gallery_layout, now, now],
            )
            .map_err(sql_error)?;
            Ok(())
        };
        match install() {
            Ok(()) => {
                conn.execute_batch("COMMIT").map_err(sql_error)?;
                Ok(())
            }
            Err(err) => {
                let _ = conn.execute_batch("ROLLBACK");
                Err(err)
            }
        }
    };
    if let Err(err) = create() {
        let _ = std::fs::remove_file(file_path);
        return Err(err);
    }
    Ok(())
}

struct DirectoryFieldPlacement {
    table_id: String,
    created_at: String,
    directory_field_id: Option<String>,
    last_position: i64,
}

fn directory_field_placements(conn: &Connection) -> RuntimeResult<Vec<DirectoryFieldPlacement>> {
    let mut stmt = conn
        .prepare(
            "
      SELECT t.id, t.created_at, f.id AS directory_field_id,
        max(0, coalesce((SELECT max(position) FROM eidos__fields WHERE table_id = t.id), 0)) AS last_position
      FROM eidos__tables t
      LEFT JOIN eidos__fields f ON f.table_id = t.id AND f.name = 'is_dir' COLLATE NOCASE
      WHERE json_extract(t.settings_json, '$.vtabModule') = 'fs_meta'
        AND json_extract(t.settings_json, '$.vtabConfig.root') = '..'
        AND (f.id IS NULL OR f.position = -1)
        AND EXISTS (
          SELECT 1 FROM pragma_table_xinfo(t.physical_name, 'main') c
          WHERE c.name = 'is_dir' AND c.type = 'INTEGER'
        )
    ",
        )
        .map_err(sql_error)?;
    let rows = stmt
        .query_map([], |row| {
            Ok(DirectoryFieldPlacement {
                table_id: row.get(0)?,
                created_at: row.get(1)?,
                directory_field_id: row.get(2)?,
                last_position: row.get(3)?,
            })
        })
        .map_err(sql_error)?;
    let mut out = Vec::new();
    for row in rows {
        let placement = row.map_err(sql_error)?;
        let foreign = placement
            .directory_field_id
            .as_ref()
            .is_some_and(|id| *id != fs_meta_directory_field_id(&placement.table_id));
        if !foreign {
            out.push(placement);
        }
    }
    Ok(out)
}

/// Places the native `is_dir` column into older writable Space catalogs.
/// Runs in one IMMEDIATE transaction, validates structurally before and
/// semantically after the change, and increments `eidos__meta.revision`
/// exactly once when (and only when) a field row changes. Files with
/// unsupported derived fields are left untouched, as before.
pub fn ensure_fs_meta_directory_field(
    file_path: &Path,
    fs_meta_extension: Option<&Path>,
) -> RuntimeResult<()> {
    let mut service = RustRuntimeService::open(file_path, false)?;
    if let Some(ext_path) = fs_meta_extension {
        let canonical = validate_extension_path(ext_path)?;
        service.load_extension(&canonical)?;
        assert_portable_fs_meta(service.connection())?;
    }
    if directory_field_placements(service.connection())?.is_empty() {
        return Ok(());
    }
    let conn = service.connection_mut();
    conn.execute_batch("BEGIN IMMEDIATE").map_err(sql_error)?;
    let apply = |conn: &Connection| -> RuntimeResult<()> {
        let tables = directory_field_placements(conn)?;
        if tables.is_empty() {
            return Ok(());
        }
        if crate::host_bridge::validate_lite_connection(conn, ValidationLevel::Structural).is_err()
        {
            return Ok(());
        }
        let unsupported = {
            let fields = eidos_file_core::model::load_fields(conn).map_err(from_core)?;
            let formulas: std::collections::HashMap<_, _> =
                eidos_file_core::model::load_formula_fields(conn)
                    .map_err(from_core)?
                    .into_iter()
                    .map(|f| (f.field_id.clone(), f))
                    .collect();
            let lookups: std::collections::HashMap<_, _> =
                eidos_file_core::model::load_lookup_fields(conn)
                    .map_err(from_core)?
                    .into_iter()
                    .map(|f| (f.field_id.clone(), f))
                    .collect();
            !crate::formula::unsupported_fields(&fields, &formulas, &lookups).is_empty()
        };
        if unsupported {
            return Ok(());
        }
        let instant = now_instant();
        for table in &tables {
            let position = if table.last_position < i64::MAX {
                table.last_position + 1
            } else {
                table.last_position
            };
            if let Some(field_id) = &table.directory_field_id {
                conn.execute(
                    "UPDATE eidos__fields SET position = ? WHERE id = ?",
                    params![position, field_id],
                )
                .map_err(sql_error)?;
            } else {
                register_fs_meta_directory_field(
                    conn,
                    &table.table_id,
                    &table.created_at,
                    position,
                )?;
            }
        }
        crate::host_bridge::validate_lite_connection(conn, ValidationLevel::Semantic)
            .map_err(|err| RuntimeErrorPayload::new("invalid-schema", err.message))?;
        ddl::increment_revision(conn, &instant).map_err(from_core)?;
        Ok(())
    };
    match apply(conn) {
        Ok(()) => {
            conn.execute_batch("COMMIT").map_err(sql_error)?;
            Ok(())
        }
        Err(err) => {
            let _ = conn.execute_batch("ROLLBACK");
            Err(err)
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use eidos_file_core::schema_ops::{NewField, SchemaLeafChange, apply_initial_table};

    fn file_with_one_table() -> (tempfile::TempDir, PathBuf) {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("project.eidos");
        ddl::create_eidos_file(&path, Some("Project")).unwrap();
        let mut conn = Connection::open(&path).unwrap();
        ddl::configure_connection(&conn).unwrap();
        apply_initial_table(
            &mut conn,
            &SchemaLeafChange::CreateTable {
                client_key: "tasks".into(),
                name: "Tasks".into(),
                position: Some("0".into()),
                settings: None,
                fields: vec![NewField {
                    client_key: "title".into(),
                    name: "Name".into(),
                    kind: eidos_file_core::model::FieldType::Text,
                    position: Some("0".into()),
                    nullable: None,
                    settings: None,
                    definition: None,
                }],
                label_field_client_key: Some("title".into()),
            },
        )
        .unwrap();
        (dir, path)
    }

    #[test]
    fn explorer_summary_reads_default_table_without_mutating() {
        let (_dir, path) = file_with_one_table();
        let before = std::fs::read(&path).unwrap();
        let summary = inspect_explorer_summary(&path, None).unwrap();
        assert_eq!(summary.table_count, 1);
        assert_eq!(summary.table_names, vec!["Tasks".to_string()]);
        assert_eq!(summary.record_count, Some(0));
        assert_eq!(std::fs::read(&path).unwrap(), before);
    }

    #[test]
    fn explorer_summary_rejects_relative_and_invalid_paths() {
        assert!(inspect_explorer_summary(Path::new("relative.eidos"), None).is_err());
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("invalid.eidos");
        std::fs::write(&path, "not SQLite").unwrap();
        assert!(inspect_explorer_summary(&path, None).is_err());
    }

    #[test]
    fn directory_field_id_is_stable() {
        let table_id = "01890f3a-7b2c-7def-8abc-0123456789ab";
        let id = fs_meta_directory_field_id(table_id);
        assert_eq!(id.len(), 36);
        assert!(id.starts_with("01890f3a-7b2c-7"));
        assert_eq!(id, fs_meta_directory_field_id(table_id));
    }
}
