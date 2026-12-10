//! Cumulative validation for the Rust Eidos File CLI.
//!
//! The alpha validator covers File identity, canonical core metadata,
//! physical user-table shape, required triggers, foreign keys, SQLite
//! integrity, and stored logical-value decoding. Formula/Lookup semantic
//! validation is provided by the canonical TypeScript Runtime when virtual
//! Fields exist.

use std::collections::{HashMap, HashSet};

use rusqlite::{Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use serde_json::Value as JsonValue;

use crate::ddl::{EIDOS_FILE_APPLICATION_ID, EIDOS_FILE_SCHEMA_VERSION};
use crate::error::{EidosError, Result};
use crate::id::is_valid_uuidv7;
use crate::jcs;
use crate::model::{
    FieldMeta, FieldType, RelationDirection, SystemRole, load_fields, load_file_meta,
    load_formula_fields, load_lookup_fields, load_relation_fields, load_tables, load_views,
};
use crate::naming::{assert_display_name, is_reserved_table_name, sqlite_nocase};
use crate::query::{ReadRowsOptions, RowQuery, read_rows};
use crate::relation;

const TEMPORAL_DEFAULTS_FEATURE: &str = "eidos:temporal-defaults";
const VIEW_ROW_ORDER_FEATURE: &str = "eidos:view-row-order";
const VIEW_ROW_ORDERS_TABLE: &str = "eidos__view_row_orders";
const VIEW_ROW_ORDERS_INDEX: &str = "eidos__view_row_orders_by_order";

#[derive(Debug, Clone, Copy, Default)]
struct IdentityFeatures {
    temporal_defaults: bool,
    view_row_order: bool,
}

fn is_valid_view_row_order_key(value: &str) -> bool {
    let bytes = value.as_bytes();
    !bytes.is_empty()
        && bytes.len() <= 256
        && bytes.iter().all(|byte| byte.is_ascii_alphanumeric())
        && bytes.last() != Some(&b'0')
}

fn view_row_order_delete_trigger_name(table_id: &str) -> String {
    format!(
        "eidos__view_row_order_delete__{}",
        table_id.replace('-', "")
    )
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum ValidationLevel {
    Identity,
    Structural,
    Content,
    Semantic,
    Full,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Severity {
    Fatal,
    Error,
    Warning,
    Info,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Diagnostic {
    pub severity: Severity,
    pub code: String,
    pub message: String,
    pub path: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ValidationReport {
    pub valid: bool,
    pub diagnostics: Vec<Diagnostic>,
    pub truncated: bool,
}

fn diagnostic(
    diagnostics: &mut Vec<Diagnostic>,
    severity: Severity,
    code: &str,
    message: impl Into<String>,
    path: impl Into<String>,
) {
    diagnostics.push(Diagnostic {
        severity,
        code: code.into(),
        message: message.into(),
        path: path.into(),
    });
}

fn validate_identity(
    conn: &Connection,
    diagnostics: &mut Vec<Diagnostic>,
) -> Option<IdentityFeatures> {
    let application_id: i64 = match conn.query_row("PRAGMA application_id", [], |row| row.get(0)) {
        Ok(value) => value,
        Err(error) => {
            diagnostic(
                diagnostics,
                Severity::Fatal,
                "file-not-sqlite",
                error.to_string(),
                "/",
            );
            return None;
        }
    };
    if application_id != i64::from(EIDOS_FILE_APPLICATION_ID) {
        diagnostic(
            diagnostics,
            Severity::Error,
            "file-identity-invalid",
            format!("application_id is {application_id}, expected {EIDOS_FILE_APPLICATION_ID}"),
            "/applicationId",
        );
    }
    let user_version: i64 = conn
        .query_row("PRAGMA user_version", [], |row| row.get(0))
        .unwrap_or(-1);
    if user_version != i64::from(EIDOS_FILE_SCHEMA_VERSION) {
        diagnostic(
            diagnostics,
            Severity::Error,
            "file-format-unsupported",
            format!("user_version is {user_version}, expected {EIDOS_FILE_SCHEMA_VERSION}"),
            "/userVersion",
        );
    }
    let encoding: String = conn
        .query_row("PRAGMA encoding", [], |row| row.get(0))
        .unwrap_or_default();
    if encoding != "UTF-8" {
        diagnostic(
            diagnostics,
            Severity::Error,
            "file-identity-invalid",
            format!("encoding is {encoding:?}, expected UTF-8"),
            "/encoding",
        );
    }
    match load_file_meta(conn) {
        Ok(meta) => {
            if (meta.format_major, meta.format_minor) != (1, 0) {
                diagnostic(
                    diagnostics,
                    Severity::Error,
                    "file-format-unsupported",
                    format!(
                        "format version is {}.{}, expected 1.0",
                        meta.format_major, meta.format_minor
                    ),
                    "/eidos__meta/format",
                );
            }
            if !is_valid_uuidv7(&meta.file_id) {
                diagnostic(
                    diagnostics,
                    Severity::Error,
                    "file-identity-invalid",
                    "file_id is not a canonical UUIDv7",
                    "/eidos__meta/file_id",
                );
            }
        }
        Err(error) => diagnostic(
            diagnostics,
            Severity::Error,
            "file-identity-invalid",
            error.to_string(),
            "/eidos__meta",
        ),
    }
    let required_features = conn
        .prepare("SELECT name,version,required,config_json FROM eidos__features ORDER BY name")
        .and_then(|mut statement| {
            let rows = statement.query_map([], |row| {
                Ok((
                    row.get::<_, String>(0)?,
                    row.get::<_, String>(1)?,
                    row.get::<_, i64>(2)?,
                    row.get::<_, String>(3)?,
                ))
            })?;
            rows.collect::<rusqlite::Result<Vec<_>>>()
        });
    let mut calendar_feature = false;
    let mut window_feature = false;
    let mut temporal_defaults_feature = false;
    let mut view_row_order_feature = false;
    match required_features {
        Ok(features) => {
            for (name, version, required, config) in features {
                if name == "eidos:calendar-query"
                    && version == "2"
                    && required == 1
                    && config == "{}"
                {
                    calendar_feature = true;
                    continue;
                }
                if name == "eidos:calendar-window"
                    && version == "1"
                    && required == 1
                    && config == "{}"
                {
                    window_feature = true;
                    continue;
                }
                if name == TEMPORAL_DEFAULTS_FEATURE
                    && version == "1"
                    && required == 1
                    && config == "{}"
                {
                    temporal_defaults_feature = true;
                    continue;
                }
                if name == VIEW_ROW_ORDER_FEATURE
                    && version == "1"
                    && required == 1
                    && config == "{}"
                {
                    view_row_order_feature = true;
                    continue;
                }
                if required != 1
                    && name != "eidos:calendar-query"
                    && name != "eidos:calendar-window"
                    && name != TEMPORAL_DEFAULTS_FEATURE
                    && name != VIEW_ROW_ORDER_FEATURE
                {
                    continue;
                }
                diagnostic(
                    diagnostics,
                    Severity::Error,
                    "file-feature-unsupported",
                    format!("required feature {name}@{version} is not supported by this CLI"),
                    format!("/eidos__features/{name}"),
                );
            }
        }
        Err(error) => diagnostic(
            diagnostics,
            Severity::Error,
            "file-core-object-invalid",
            error.to_string(),
            "/eidos__features",
        ),
    }
    if window_feature && !calendar_feature {
        diagnostic(
            diagnostics,
            Severity::Error,
            "file-core-object-invalid",
            "Calendar window feature requires calendar query version 2",
            "/eidos__features/eidos:calendar-window",
        );
    }
    if !calendar_feature || !window_feature {
        let scan = || -> rusqlite::Result<Vec<String>> {
            let mut statement =
                conn.prepare("SELECT id,query_json FROM eidos__views ORDER BY id")?;
            let views = statement.query_map([], |row| {
                Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?))
            })?;
            let mut invalid = Vec::new();
            for view in views {
                let (id, query) = view?;
                if serde_json::from_str::<JsonValue>(&query)
                    .ok()
                    .is_some_and(|query| {
                        (!calendar_feature
                            && (has_calendar_period(&query)
                                || has_calendar_filter(&query, "calendar-window")))
                            || (!window_feature && has_calendar_filter(&query, "calendar-window"))
                    })
                {
                    invalid.push(id);
                }
            }
            Ok(invalid)
        };
        match scan() {
            Ok(ids) => {
                for id in ids {
                    diagnostic(
                        diagnostics,
                        Severity::Error,
                        "file-core-object-invalid",
                        "Calendar Views require their calendar query and window features",
                        format!("/eidos__views/{id}"),
                    );
                }
            }
            Err(error) => diagnostic(
                diagnostics,
                Severity::Error,
                "file-core-object-invalid",
                error.to_string(),
                "/eidos__views",
            ),
        }
    }
    (!diagnostics
        .iter()
        .any(|item| item.severity <= Severity::Error))
    .then_some(IdentityFeatures {
        temporal_defaults: temporal_defaults_feature,
        view_row_order: view_row_order_feature,
    })
}

fn has_calendar_period(value: &JsonValue) -> bool {
    has_calendar_filter(value, "calendar-period")
}

pub fn has_calendar_filter(value: &JsonValue, operator: &str) -> bool {
    let Some(node) = value.as_object() else {
        return false;
    };
    if node.get("op").and_then(JsonValue::as_str) == Some(operator) {
        return true;
    }
    if let Some(filter) = node.get("filter") {
        return has_calendar_filter(filter, operator);
    }
    match node.get("op").and_then(JsonValue::as_str) {
        Some("and" | "or") => node
            .get("args")
            .and_then(JsonValue::as_array)
            .is_some_and(|args| args.iter().any(|arg| has_calendar_filter(arg, operator))),
        Some("not") => node
            .get("arg")
            .is_some_and(|arg| has_calendar_filter(arg, operator)),
        _ => false,
    }
}

fn expected_sql_type(field: &FieldMeta) -> Option<&'static str> {
    match field.field_type {
        FieldType::Number => Some("REAL"),
        FieldType::Integer | FieldType::Checkbox => Some("INTEGER"),
        FieldType::Formula | FieldType::Lookup => None,
        _ => field.physical_name.as_ref().map(|_| "TEXT"),
    }
}

fn validate_view_query_field_references(
    value: &JsonValue,
    field_ids: &HashSet<&str>,
) -> std::result::Result<(), String> {
    match value {
        JsonValue::Array(values) => {
            for value in values {
                validate_view_query_field_references(value, field_ids)?;
            }
        }
        JsonValue::Object(object) => {
            for key in ["fieldId", "field"] {
                if let Some(value) = object.get(key) {
                    let field_id = value
                        .as_str()
                        .ok_or_else(|| format!("View query {key} must be a string"))?;
                    if !field_ids.contains(field_id) {
                        return Err("View filter references an unknown Field ID".into());
                    }
                }
            }
            for value in object.values() {
                validate_view_query_field_references(value, field_ids)?;
            }
        }
        _ => {}
    }
    Ok(())
}

fn validate_view_layout_field_references(
    value: &JsonValue,
    field_ids: &HashSet<&str>,
) -> std::result::Result<(), String> {
    let object = value
        .as_object()
        .ok_or_else(|| "View layout_json must be an object".to_string())?;
    for key in ["cardFields", "fieldOrder", "hiddenFields"] {
        let Some(value) = object.get(key) else {
            continue;
        };
        let values = value
            .as_array()
            .ok_or_else(|| format!("View {key} must contain Field IDs from its Table"))?;
        if !values
            .iter()
            .all(|value| value.as_str().is_some_and(|id| field_ids.contains(id)))
        {
            return Err(format!("View {key} must contain Field IDs from its Table"));
        }
    }
    for key in ["coverField", "groupField", "dateField"] {
        let Some(value) = object.get(key) else {
            continue;
        };
        if !value.is_null()
            && !value
                .as_str()
                .is_some_and(|field_id| field_ids.contains(field_id))
        {
            return Err(format!(
                "View {key} must be null or a Field ID from its Table"
            ));
        }
    }
    if let Some(value) = object.get("fieldWidths") {
        let widths = value
            .as_object()
            .ok_or_else(|| "View fieldWidths must be an object".to_string())?;
        if widths
            .keys()
            .any(|field_id| !field_ids.contains(field_id.as_str()))
        {
            return Err("View fieldWidths keys must be Field IDs from its Table".into());
        }
    }
    Ok(())
}

fn validate_structural(
    conn: &Connection,
    diagnostics: &mut Vec<Diagnostic>,
    features: IdentityFeatures,
) -> bool {
    let temporal_defaults_feature = features.temporal_defaults;
    let view_row_order_feature = features.view_row_order;
    let tables = match load_tables(conn) {
        Ok(tables) => tables,
        Err(error) => {
            diagnostic(
                diagnostics,
                Severity::Error,
                "file-metadata-invalid",
                error.to_string(),
                "/eidos__tables",
            );
            return false;
        }
    };
    let fields = match load_fields(conn) {
        Ok(fields) => fields,
        Err(error) => {
            diagnostic(
                diagnostics,
                Severity::Error,
                "file-metadata-invalid",
                error.to_string(),
                "/eidos__fields",
            );
            return false;
        }
    };
    let relations = match load_relation_fields(conn) {
        Ok(relations) => relations,
        Err(error) => {
            diagnostic(
                diagnostics,
                Severity::Error,
                "file-definition-invalid",
                error.to_string(),
                "/eidos__relation_fields",
            );
            Vec::new()
        }
    };
    if let Err(error) = load_formula_fields(conn) {
        diagnostic(
            diagnostics,
            Severity::Error,
            "file-definition-invalid",
            error.to_string(),
            "/eidos__formula_fields",
        );
    }
    if let Err(error) = load_lookup_fields(conn) {
        diagnostic(
            diagnostics,
            Severity::Error,
            "file-definition-invalid",
            error.to_string(),
            "/eidos__lookup_fields",
        );
    }
    let views = match load_views(conn) {
        Ok(views) => views,
        Err(error) => {
            diagnostic(
                diagnostics,
                Severity::Error,
                "file-metadata-invalid",
                error.to_string(),
                "/eidos__views",
            );
            Vec::new()
        }
    };

    let table_ids: HashSet<&str> = tables.iter().map(|table| table.id.as_str()).collect();
    let field_ids: HashSet<&str> = fields.iter().map(|field| field.id.as_str()).collect();
    let mut view_names = HashSet::new();
    for view in &views {
        if assert_display_name(&view.name, "View name").is_err() {
            diagnostic(
                diagnostics,
                Severity::Error,
                "file-metadata-invalid",
                "view name is invalid",
                format!("/views/{}/name", view.id),
            );
        }
        if !view_names.insert((view.table_id.clone(), sqlite_nocase(&view.name))) {
            diagnostic(
                diagnostics,
                Severity::Error,
                "file-metadata-invalid",
                "view names must be unique within a table under SQLite NOCASE",
                format!("/views/{}/name", view.id),
            );
        }
        if !table_ids.contains(view.table_id.as_str()) {
            diagnostic(
                diagnostics,
                Severity::Error,
                "file-reference-invalid",
                "View references an unknown Table",
                format!("/views/{}/tableId", view.id),
            );
            continue;
        }
        let view_field_ids: HashSet<&str> = fields
            .iter()
            .filter(|field| field.table_id == view.table_id)
            .map(|field| field.id.as_str())
            .collect();
        for (raw, member) in [(&view.query_json, "query"), (&view.layout_json, "layout")] {
            if !jcs::is_canonical_jcs(raw) {
                diagnostic(
                    diagnostics,
                    Severity::Error,
                    "file-json-invalid",
                    format!("View {member}_json is not canonical JSON"),
                    format!("/views/{}/{member}", view.id),
                );
                continue;
            }
            let value: JsonValue = match serde_json::from_str::<JsonValue>(raw) {
                Ok(value) if value.is_object() => value,
                Ok(_) => {
                    diagnostic(
                        diagnostics,
                        Severity::Error,
                        "file-json-invalid",
                        format!("View {member}_json must be an object"),
                        format!("/views/{}/{member}", view.id),
                    );
                    continue;
                }
                Err(error) => {
                    diagnostic(
                        diagnostics,
                        Severity::Error,
                        "file-json-invalid",
                        error.to_string(),
                        format!("/views/{}/{member}", view.id),
                    );
                    continue;
                }
            };
            let result = if member == "query" {
                validate_view_query_field_references(&value, &view_field_ids)
            } else {
                validate_view_layout_field_references(&value, &view_field_ids)
            };
            if let Err(message) = result {
                diagnostic(
                    diagnostics,
                    Severity::Error,
                    "file-reference-invalid",
                    message,
                    format!("/views/{}/{member}", view.id),
                );
            }
        }
    }
    let mut table_names = HashSet::new();
    for table in &tables {
        if !table_names.insert(sqlite_nocase(&table.name)) {
            diagnostic(
                diagnostics,
                Severity::Error,
                "file-metadata-invalid",
                "table names must be unique under SQLite NOCASE",
                format!("/tables/{}/name", table.id),
            );
        }
        if is_reserved_table_name(&table.name) || table.physical_name != table.name {
            diagnostic(
                diagnostics,
                Severity::Error,
                "file-physical-schema-invalid",
                "table physical name must exactly equal its non-reserved display name",
                format!("/tables/{}/physical", table.id),
            );
        }
        let table_fields: Vec<&FieldMeta> = fields
            .iter()
            .filter(|field| field.table_id == table.id)
            .collect();
        let mut field_names = HashSet::new();
        for field in &table_fields {
            if let Ok(settings) = serde_json::from_str::<JsonValue>(&field.settings_json)
                && let Some(default) = settings
                    .get("defaultValue")
                    .filter(|value| !value.is_null())
            {
                let violation = if default.as_str() != Some("now")
                    || !matches!(field.field_type, FieldType::Date | FieldType::Datetime)
                    || field.system_role.is_some()
                    || field.physical_name.is_none()
                    || settings["writable"] == false
                    || settings["readOnly"] == true
                    || settings["isSystem"] == true
                {
                    Some("defaultValue must be now on a writable stored Date or Datetime Field")
                } else if !temporal_defaults_feature {
                    Some("Temporal defaults require the eidos:temporal-defaults feature")
                } else {
                    None
                };
                if let Some(message) = violation {
                    diagnostic(
                        diagnostics,
                        Severity::Error,
                        "file-metadata-invalid",
                        message,
                        format!("/fields/{}/settings/defaultValue", field.id),
                    );
                }
            }
            if !field_names.insert(sqlite_nocase(&field.name)) {
                diagnostic(
                    diagnostics,
                    Severity::Error,
                    "file-metadata-invalid",
                    "field names must be unique within a table under SQLite NOCASE",
                    format!("/fields/{}/name", field.id),
                );
            }
            if field
                .physical_name
                .as_ref()
                .is_some_and(|physical| physical != &field.name)
            {
                diagnostic(
                    diagnostics,
                    Severity::Error,
                    "file-physical-schema-invalid",
                    "stored field physical name must exactly equal its display name",
                    format!("/fields/{}/physical", field.id),
                );
            }
        }
        for role in [
            SystemRole::RowId,
            SystemRole::CreatedTime,
            SystemRole::UpdatedTime,
        ] {
            if table_fields
                .iter()
                .filter(|field| field.system_role == Some(role))
                .count()
                != 1
            {
                diagnostic(
                    diagnostics,
                    Severity::Error,
                    "file-metadata-invalid",
                    format!(
                        "table {} must have exactly one {} field",
                        table.id,
                        role.as_str()
                    ),
                    format!("/tables/{}/systemRoles/{}", table.id, role.as_str()),
                );
            }
        }
        if !table_fields
            .iter()
            .any(|field| field.id == table.label_field_id)
        {
            diagnostic(
                diagnostics,
                Severity::Error,
                "file-reference-invalid",
                "record label does not identify a field in its table",
                format!("/tables/{}/labelFieldId", table.id),
            );
        }
        if !jcs::is_canonical_jcs(&table.settings_json) {
            diagnostic(
                diagnostics,
                Severity::Error,
                "file-json-invalid",
                "table settings_json is not canonical JSON",
                format!("/tables/{}/settings", table.id),
            );
        }
        let table_flags: Option<(i64, i64)> = conn
            .query_row(
                "SELECT wr,strict FROM pragma_table_list WHERE name=? AND schema='main'",
                [table.physical_name.as_str()],
                |row| Ok((row.get(0)?, row.get(1)?)),
            )
            .optional()
            .unwrap_or(None);
        if table_flags != Some((1, 1)) {
            diagnostic(
                diagnostics,
                Severity::Error,
                "file-physical-schema-invalid",
                "user table must exist as STRICT, WITHOUT ROWID",
                format!("/tables/{}/physical", table.id),
            );
            continue;
        }
        let columns: HashMap<String, String> = conn
            .prepare("SELECT name,type FROM pragma_table_xinfo(?)")
            .and_then(|mut statement| {
                let rows = statement.query_map([table.physical_name.as_str()], |row| {
                    Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?))
                })?;
                rows.collect::<rusqlite::Result<HashMap<_, _>>>()
            })
            .unwrap_or_default();
        for field in table_fields {
            if !jcs::is_canonical_jcs(&field.settings_json) {
                diagnostic(
                    diagnostics,
                    Severity::Error,
                    "file-json-invalid",
                    "field settings_json is not canonical JSON",
                    format!("/fields/{}/settings", field.id),
                );
            }
            if let (Some(physical), Some(expected)) =
                (&field.physical_name, expected_sql_type(field))
                && columns.get(physical).map(String::as_str) != Some(expected)
            {
                diagnostic(
                    diagnostics,
                    Severity::Error,
                    "file-physical-schema-invalid",
                    format!("field column {physical:?} must have declared type {expected}"),
                    format!("/fields/{}/physical", field.id),
                );
            }
        }
        let trigger = relation::row_id_immutable_trigger_name(&table.id).unwrap_or_default();
        let exists: bool = conn
            .query_row(
                "SELECT EXISTS(SELECT 1 FROM sqlite_schema WHERE type='trigger' AND name=?)",
                [trigger],
                |row| row.get(0),
            )
            .unwrap_or(false);
        if !exists {
            diagnostic(
                diagnostics,
                Severity::Error,
                "file-trigger-invalid",
                "row-id immutability trigger is missing",
                format!("/tables/{}/triggers/row-id", table.id),
            );
        }
    }
    for field in &fields {
        if !table_ids.contains(field.table_id.as_str()) {
            diagnostic(
                diagnostics,
                Severity::Error,
                "file-reference-invalid",
                "field references a missing table",
                format!("/fields/{}/tableId", field.id),
            );
        }
        let subtype_count = usize::from(relations.iter().any(|item| item.field_id == field.id))
            + usize::from(
                conn.query_row(
                    "SELECT EXISTS(SELECT 1 FROM eidos__formula_fields WHERE field_id=?)",
                    [field.id.as_str()],
                    |row| row.get::<_, bool>(0),
                )
                .unwrap_or(false),
            )
            + usize::from(
                conn.query_row(
                    "SELECT EXISTS(SELECT 1 FROM eidos__lookup_fields WHERE field_id=?)",
                    [field.id.as_str()],
                    |row| row.get::<_, bool>(0),
                )
                .unwrap_or(false),
            );
        let expected = usize::from(matches!(
            field.field_type,
            FieldType::Relation | FieldType::Formula | FieldType::Lookup
        ));
        if subtype_count != expected {
            diagnostic(
                diagnostics,
                Severity::Error,
                "file-definition-invalid",
                "field subtype metadata does not match its type",
                format!("/fields/{}/definition", field.id),
            );
        }
    }
    for definition in &relations {
        if !field_ids.contains(definition.field_id.as_str())
            || !table_ids.contains(definition.target_table_id.as_str())
        {
            diagnostic(
                diagnostics,
                Severity::Error,
                "file-reference-invalid",
                "Relation definition references a missing field/table",
                format!("/relations/{}", definition.field_id),
            );
        }
        if definition.direction == RelationDirection::Forward {
            let expected_names = [
                relation::relation_validate_insert_trigger_name(&definition.field_id),
                relation::relation_validate_update_trigger_name(&definition.field_id),
            ];
            for name in expected_names.into_iter().flatten() {
                let exists: bool = conn
                    .query_row(
                        "SELECT EXISTS(SELECT 1 FROM sqlite_schema WHERE type='trigger' AND name=?)",
                        [name],
                        |row| row.get(0),
                    )
                    .unwrap_or(false);
                if !exists {
                    diagnostic(
                        diagnostics,
                        Severity::Error,
                        "file-trigger-invalid",
                        "Relation validation trigger is missing",
                        format!("/relations/{}/triggers", definition.field_id),
                    );
                }
            }
        }
    }
    if view_row_order_feature {
        let table_flags: Option<(i64, i64)> = conn
            .query_row(
                "SELECT wr,strict FROM pragma_table_list WHERE name=? AND schema='main'",
                [VIEW_ROW_ORDERS_TABLE],
                |row| Ok((row.get(0)?, row.get(1)?)),
            )
            .optional()
            .unwrap_or(None);
        if table_flags != Some((1, 1)) {
            diagnostic(
                diagnostics,
                Severity::Error,
                "file-core-object-invalid",
                "eidos__view_row_orders must exist as STRICT, WITHOUT ROWID",
                "/eidos__view_row_orders",
            );
        } else {
            let columns: HashSet<String> = conn
                .prepare("SELECT name FROM pragma_table_xinfo(?)")
                .and_then(|mut statement| {
                    let rows = statement
                        .query_map([VIEW_ROW_ORDERS_TABLE], |row| row.get::<_, String>(0))?;
                    rows.collect::<rusqlite::Result<HashSet<_>>>()
                })
                .unwrap_or_default();
            for column in ["view_id", "row_id", "order_key", "updated_at"] {
                if !columns.contains(column) {
                    diagnostic(
                        diagnostics,
                        Severity::Error,
                        "file-core-object-invalid",
                        format!("eidos__view_row_orders is missing column {column}"),
                        format!("/eidos__view_row_orders/{column}"),
                    );
                }
            }
        }
        let has_index: bool = conn
            .query_row(
                "SELECT EXISTS(SELECT 1 FROM sqlite_schema WHERE type='index' AND name=?)",
                [VIEW_ROW_ORDERS_INDEX],
                |row| row.get(0),
            )
            .unwrap_or(false);
        if !has_index {
            diagnostic(
                diagnostics,
                Severity::Error,
                "file-index-invalid",
                "Missing required eidos__view_row_orders_by_order index",
                "/eidos__view_row_orders_by_order",
            );
        }
        for table in &tables {
            let trigger_name = view_row_order_delete_trigger_name(&table.id);
            let exists: bool = conn
                .query_row(
                    "SELECT EXISTS(SELECT 1 FROM sqlite_schema WHERE type='trigger' AND name=?)",
                    [trigger_name.as_str()],
                    |row| row.get(0),
                )
                .unwrap_or(false);
            if !exists {
                diagnostic(
                    diagnostics,
                    Severity::Error,
                    "file-trigger-invalid",
                    "Missing view row order delete cleanup trigger",
                    format!("/tables/{}/triggers", table.id),
                );
            }
        }
    } else {
        let has_undeclared: bool = conn
            .query_row(
                "SELECT EXISTS(SELECT 1 FROM sqlite_schema WHERE name=? OR name=? OR name LIKE 'eidos__view_row_order_delete__%')",
                [VIEW_ROW_ORDERS_TABLE, VIEW_ROW_ORDERS_INDEX],
                |row| row.get(0),
            )
            .unwrap_or(false);
        if has_undeclared {
            diagnostic(
                diagnostics,
                Severity::Error,
                "file-core-object-invalid",
                "View row order objects require the eidos:view-row-order feature",
                "/eidos__view_row_orders",
            );
        }
    }
    !diagnostics
        .iter()
        .any(|item| item.severity <= Severity::Error)
}

fn validate_content(
    conn: &Connection,
    diagnostics: &mut Vec<Diagnostic>,
    view_row_order_feature: bool,
) {
    let quick_check: String = conn
        .query_row("PRAGMA quick_check", [], |row| row.get(0))
        .unwrap_or_else(|error| error.to_string());
    if quick_check != "ok" {
        diagnostic(
            diagnostics,
            Severity::Fatal,
            "file-integrity-invalid",
            quick_check,
            "/quickCheck",
        );
        return;
    }
    let mut statement = match conn.prepare("PRAGMA foreign_key_check") {
        Ok(statement) => statement,
        Err(error) => {
            diagnostic(
                diagnostics,
                Severity::Error,
                "file-integrity-invalid",
                error.to_string(),
                "/foreignKeyCheck",
            );
            return;
        }
    };
    match statement
        .query([])
        .and_then(|mut rows| rows.next().map(|row| row.is_some()))
    {
        Ok(true) => diagnostic(
            diagnostics,
            Severity::Error,
            "file-integrity-invalid",
            "PRAGMA foreign_key_check returned at least one row",
            "/foreignKeyCheck",
        ),
        Err(error) => diagnostic(
            diagnostics,
            Severity::Error,
            "file-integrity-invalid",
            error.to_string(),
            "/foreignKeyCheck",
        ),
        Ok(false) => {}
    }
    let tables = match load_tables(conn) {
        Ok(tables) => tables,
        Err(_) => return,
    };
    let fields = match load_fields(conn) {
        Ok(fields) => fields,
        Err(_) => return,
    };
    for table in &tables {
        let table_fields: Vec<FieldMeta> = fields
            .iter()
            .filter(|field| field.table_id == table.id)
            .cloned()
            .collect();
        if let Err(error) = read_rows(
            conn,
            table,
            &table_fields,
            &RowQuery::default(),
            &ReadRowsOptions::default(),
        ) {
            diagnostic(
                diagnostics,
                Severity::Error,
                "file-cell-invalid",
                error.to_string(),
                format!("/tables/{}/rows", table.id),
            );
        }
    }
    if view_row_order_feature {
        let views = load_views(conn).unwrap_or_default();
        let view_tables: HashMap<&str, &str> = views
            .iter()
            .map(|view| (view.id.as_str(), view.table_id.as_str()))
            .collect();
        let table_physical: HashMap<&str, &str> = tables
            .iter()
            .map(|table| (table.id.as_str(), table.physical_name.as_str()))
            .collect();
        if let Ok(mut statement) = conn.prepare(
            "SELECT view_id, row_id, order_key, updated_at FROM eidos__view_row_orders ORDER BY view_id, row_id",
        ) && let Ok(rows) = statement.query_map([], |row| {
            Ok((
                row.get::<_, String>(0)?,
                row.get::<_, String>(1)?,
                row.get::<_, String>(2)?,
                row.get::<_, String>(3)?,
            ))
        }) {
            for entry in rows.flatten() {
                let (view_id, row_id, order_key, updated_at) = entry;
                if !is_valid_uuidv7(&view_id) || !view_tables.contains_key(view_id.as_str()) {
                    diagnostic(
                        diagnostics,
                        Severity::Error,
                        "file-reference-invalid",
                        "view row order references an unknown View ID",
                        format!("/eidos__view_row_orders/{view_id}/{row_id}"),
                    );
                    continue;
                }
                if !is_valid_uuidv7(&row_id) {
                    diagnostic(
                        diagnostics,
                        Severity::Error,
                        "file-metadata-invalid",
                        "view row order row_id is not a canonical UUIDv7",
                        format!("/eidos__view_row_orders/{view_id}/{row_id}"),
                    );
                    continue;
                }
                if !is_valid_view_row_order_key(&order_key) {
                    diagnostic(
                        diagnostics,
                        Severity::Error,
                        "file-metadata-invalid",
                        "view row order key is invalid",
                        format!("/eidos__view_row_orders/{view_id}/{row_id}"),
                    );
                }
                if crate::time::assert_instant(&updated_at, "updated_at").is_err() {
                    diagnostic(
                        diagnostics,
                        Severity::Error,
                        "file-metadata-invalid",
                        "view row order updated_at is not a canonical UTC instant",
                        format!("/eidos__view_row_orders/{view_id}/{row_id}"),
                    );
                }
                if let Some(table_id) = view_tables.get(view_id.as_str())
                    && let Some(physical_name) = table_physical.get(table_id)
                {
                    let sql = format!(
                        "SELECT EXISTS(SELECT 1 FROM \"{}\" WHERE \"_id\"=?)",
                        physical_name.replace('"', "\"\"")
                    );
                    let exists: bool = conn
                        .query_row(&sql, [row_id.as_str()], |row| row.get(0))
                        .unwrap_or(false);
                    if !exists {
                        diagnostic(
                            diagnostics,
                            Severity::Warning,
                            "file-reference-invalid",
                            "view row order references a missing Row ID",
                            format!("/eidos__view_row_orders/{view_id}/{row_id}"),
                        );
                    }
                }
            }
        }
    }
}

pub fn validate(
    conn: &Connection,
    level: ValidationLevel,
    diagnostics_limit: usize,
) -> Result<ValidationReport> {
    if diagnostics_limit == 0 {
        return Err(EidosError::InvalidRequest(
            "diagnosticsLimit must be positive".into(),
        ));
    }
    let mut diagnostics = Vec::new();
    let identity_features = validate_identity(conn, &mut diagnostics);
    let structural_valid = identity_features.is_some_and(|features| {
        level < ValidationLevel::Structural || validate_structural(conn, &mut diagnostics, features)
    });
    if structural_valid
        && matches!(
            level,
            ValidationLevel::Content | ValidationLevel::Semantic | ValidationLevel::Full
        )
    {
        validate_content(
            conn,
            &mut diagnostics,
            identity_features.is_some_and(|features| features.view_row_order),
        );
    }
    diagnostics.sort_by(|left, right| {
        (left.severity, &left.code, &left.path).cmp(&(right.severity, &right.code, &right.path))
    });
    let valid = !diagnostics
        .iter()
        .any(|item| item.severity <= Severity::Error);
    let truncated = diagnostics.len() > diagnostics_limit;
    diagnostics.truncate(diagnostics_limit);
    Ok(ValidationReport {
        valid,
        diagnostics,
        truncated,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::ddl;
    use crate::id::generate_uuidv7;
    use crate::model::{FieldType, load_fields, load_tables, load_views};
    use crate::schema_ops::{NewField, SchemaLeafChange, apply_initial_table};
    use serde_json::json;

    fn file_with_view() -> (tempfile::TempDir, Connection, String, String) {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("views.eidos");
        ddl::create_eidos_file(&path, Some("Views")).unwrap();
        let mut conn = Connection::open(path).unwrap();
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
                    name: "Title".into(),
                    kind: FieldType::Text,
                    position: Some("0".into()),
                    nullable: None,
                    settings: None,
                    definition: None,
                }],
                label_field_client_key: Some("title".into()),
            },
        )
        .unwrap();
        let table = load_tables(&conn).unwrap().remove(0);
        let field = load_fields(&conn)
            .unwrap()
            .into_iter()
            .find(|field| field.table_id == table.id && field.name == "Title")
            .unwrap();
        (dir, conn, table.id, field.id)
    }

    #[test]
    fn fresh_file_passes_full_validation() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("valid.eidos");
        ddl::create_eidos_file(&path, Some("Valid")).unwrap();
        let conn = Connection::open(path).unwrap();
        ddl::configure_connection(&conn).unwrap();
        let report = validate(&conn, ValidationLevel::Full, 100).unwrap();
        assert!(report.valid, "{:?}", report.diagnostics);
    }

    #[test]
    fn rejects_noncanonical_temporal_default_feature_declarations() {
        let (_dir, conn, _, _) = file_with_view();
        for (version, required, config) in [
            ("2", 1, "{}"),
            ("1", 0, "{}"),
            ("1", 1, r#"{"extra":true}"#),
        ] {
            conn.execute(
                "INSERT OR REPLACE INTO eidos__features (name, version, required, config_json)
                 VALUES (?, ?, ?, ?)",
                rusqlite::params![TEMPORAL_DEFAULTS_FEATURE, version, required, config],
            )
            .unwrap();
            let report = validate(&conn, ValidationLevel::Full, 100).unwrap();
            assert!(!report.valid);
            assert!(report.diagnostics.iter().any(|diagnostic| {
                diagnostic.code == "file-feature-unsupported"
                    && diagnostic.path == "/eidos__features/eidos:temporal-defaults"
            }));
        }
    }

    #[test]
    fn rejects_temporal_defaults_on_unsupported_fields_or_without_a_feature() {
        let (_dir, conn, _, field_id) = file_with_view();
        conn.execute(
            "UPDATE eidos__fields SET settings_json = ? WHERE id = ?",
            [r#"{"defaultValue":"now"}"#, &field_id],
        )
        .unwrap();
        let invalid_type = validate(&conn, ValidationLevel::Full, 100).unwrap();
        assert!(!invalid_type.valid);
        assert!(invalid_type.diagnostics.iter().any(|diagnostic| {
            diagnostic.message
                == "defaultValue must be now on a writable stored Date or Datetime Field"
        }));

        conn.execute(
            "UPDATE eidos__fields SET type = 'date' WHERE id = ?",
            [field_id],
        )
        .unwrap();
        let missing_feature = validate(&conn, ValidationLevel::Full, 100).unwrap();
        assert!(!missing_feature.valid);
        assert!(missing_feature.diagnostics.iter().any(|diagnostic| {
            diagnostic.message == "Temporal defaults require the eidos:temporal-defaults feature"
        }));
    }

    #[test]
    fn invalid_stored_url_fails_content_validation() {
        let (_dir, conn, _table_id, field_id) = file_with_view();
        conn.execute("UPDATE eidos__fields SET type='url' WHERE id=?", [field_id])
            .unwrap();
        let row_id = generate_uuidv7();
        conn.execute(
            "INSERT INTO \"Tasks\"(_id,_created_at,_updated_at,\"Title\") VALUES(?,?,?,?)",
            rusqlite::params![
                row_id,
                "2026-09-01T00:00:00.000Z",
                "2026-09-01T00:00:00.000Z",
                "https://example.com/bad path",
            ],
        )
        .unwrap();

        let report = validate(&conn, ValidationLevel::Content, 100).unwrap();
        assert!(!report.valid);
        assert!(report.diagnostics.iter().any(|item| {
            item.code == "file-cell-invalid" && item.message.contains("URI-reference")
        }));
    }

    #[test]
    fn canonical_saved_view_field_references_pass_full_validation() {
        let (_dir, conn, _table_id, field_id) = file_with_view();
        let view = load_views(&conn).unwrap().remove(0);
        let query_json = jcs::to_jcs(&json!({
            "filter": {"fieldId": field_id, "op": "eq", "value": "Roadmap"},
            "sort": [{"direction": "asc", "fieldId": field_id}],
        }))
        .unwrap();
        conn.execute(
            "UPDATE eidos__views SET query_json=? WHERE id=?",
            [&query_json, &view.id],
        )
        .unwrap();

        let report = validate(&conn, ValidationLevel::Full, 100).unwrap();
        assert!(report.valid, "{:?}", report.diagnostics);
    }

    #[test]
    fn saved_view_unknown_field_reference_fails_full_validation() {
        let (_dir, conn, _table_id, _field_id) = file_with_view();
        let view = load_views(&conn).unwrap().remove(0);
        let unknown_field_id = generate_uuidv7();
        let query_json = jcs::to_jcs(&json!({
            "filter": {
                "fieldId": unknown_field_id,
                "op": "eq",
                "value": "Roadmap"
            }
        }))
        .unwrap();
        conn.execute(
            "UPDATE eidos__views SET query_json=? WHERE id=?",
            [&query_json, &view.id],
        )
        .unwrap();

        let report = validate(&conn, ValidationLevel::Full, 100).unwrap();
        assert!(!report.valid);
        assert!(report.diagnostics.iter().any(|item| {
            item.code == "file-reference-invalid"
                && item.path == format!("/views/{}/query", view.id)
                && item.message == "View filter references an unknown Field ID"
        }));
    }

    #[test]
    fn validates_view_row_order_feature_and_objects() {
        let (_dir, conn, table_id, _field_id) = file_with_view();
        let view = load_views(&conn).unwrap().remove(0);
        let row_id = generate_uuidv7();
        conn.execute(
            r#"INSERT INTO "Tasks" ("_id", "_created_at", "_updated_at", "Title") VALUES (?, ?, ?, ?)"#,
            [
                row_id.as_str(),
                "2026-09-01T00:00:00.000Z",
                "2026-09-01T00:00:00.000Z",
                "Task 1",
            ],
        )
        .unwrap();

        conn.execute(
            "INSERT INTO eidos__features (name, version, required, config_json) VALUES ('eidos:view-row-order', '1', 1, '{}')",
            [],
        )
        .unwrap();

        // Missing table/index/trigger fails structural validation
        let missing = validate(&conn, ValidationLevel::Structural, 100).unwrap();
        assert!(!missing.valid);
        assert!(
            missing
                .diagnostics
                .iter()
                .any(|d| d.path == "/eidos__view_row_orders")
        );

        // Install canonical table, index, and per-table delete trigger
        let trigger_name = view_row_order_delete_trigger_name(&table_id);
        conn.execute_batch(&format!(
            r#"
            CREATE TABLE eidos__view_row_orders(
              view_id TEXT NOT NULL COLLATE BINARY REFERENCES eidos__views(id) ON DELETE CASCADE,
              row_id TEXT NOT NULL COLLATE BINARY,
              order_key TEXT NOT NULL COLLATE BINARY,
              updated_at TEXT NOT NULL,
              PRIMARY KEY(view_id, row_id)
            ) STRICT, WITHOUT ROWID;
            CREATE INDEX eidos__view_row_orders_by_order
              ON eidos__view_row_orders(view_id, order_key COLLATE BINARY, row_id COLLATE BINARY);
            CREATE TRIGGER "{trigger_name}"
            AFTER DELETE ON "Tasks"
            BEGIN
              DELETE FROM eidos__view_row_orders
              WHERE row_id = OLD."_id"
                AND view_id IN (SELECT id FROM eidos__views WHERE table_id = '{table_id}');
            END;
            "#
        ))
        .unwrap();
        conn.execute(
            "INSERT INTO eidos__view_row_orders (view_id, row_id, order_key, updated_at) VALUES (?, ?, ?, ?)",
            [view.id.as_str(), row_id.as_str(), "V1", "2026-09-01T00:00:01.000Z"],
        )
        .unwrap();

        let ok = validate(&conn, ValidationLevel::Full, 100).unwrap();
        assert!(ok.valid, "{:?}", ok.diagnostics);

        // Removing feature while keeping table fails structural validation
        conn.execute(
            "DELETE FROM eidos__features WHERE name = 'eidos:view-row-order'",
            [],
        )
        .unwrap();
        let undeclared = validate(&conn, ValidationLevel::Structural, 100).unwrap();
        assert!(!undeclared.valid);
        assert!(undeclared.diagnostics.iter().any(|d| {
            d.code == "file-core-object-invalid"
                && d.message == "View row order objects require the eidos:view-row-order feature"
        }));
    }
}
