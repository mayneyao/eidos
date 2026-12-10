//! Revision-checked Eidos File schema mutations used by the agent CLI.
//!
//! This direct Rust layer deliberately implements the high-value stored-field
//! surface: table lifecycle, stored scalar/list fields, forward Relations,
//! display renames, File title/default Table, and safe deletion. Formula,
//! Lookup, and inverse-Relation changes are handled by the canonical Runtime
//! bridge in the Agent CLI; existing definitions remain visible here for
//! inspection and stored-only callers.

use std::collections::HashSet;

use rusqlite::{Connection, OptionalExtension, TransactionBehavior};
use serde::{Deserialize, Serialize};
use serde_json::Value as JsonValue;

use crate::ddl;
use crate::error::{EidosError, Result};
use crate::id::generate_uuidv7;
use crate::jcs;
use crate::model::{
    FieldMeta, FieldType, OnDeletePolicy, RelationCardinality, RelationDirection,
    RelationFieldMeta, SystemRole, TableMeta, load_fields, load_file_meta, load_relation_fields,
    load_tables, load_views,
};
use crate::naming::{assert_display_name, assert_table_name, quote_identifier, sqlite_nocase};
use crate::relation;
use crate::time::now_instant;

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all_fields = "camelCase")]
pub enum SchemaLeafChange {
    #[serde(rename = "create-table")]
    CreateTable {
        client_key: String,
        name: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        position: Option<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        settings: Option<JsonValue>,
        fields: Vec<NewField>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        label_field_client_key: Option<String>,
    },
    #[serde(rename = "create-field")]
    CreateField { table_id: String, field: NewField },
    #[serde(rename = "rename-table")]
    RenameTable { table_id: String, name: String },
    #[serde(rename = "rename-field")]
    RenameField { field_id: String, name: String },
    #[serde(rename = "delete-table")]
    DeleteTable { table_id: String },
    #[serde(rename = "delete-field")]
    DeleteField {
        field_id: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        replacement_label_field_id: Option<String>,
    },
    #[serde(rename = "set-file-title")]
    SetFileTitle { title: String },
    #[serde(rename = "set-default-table")]
    SetDefaultTable { table_id: Option<String> },
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NewField {
    pub client_key: String,
    pub name: String,
    pub kind: FieldType,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub position: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub nullable: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub settings: Option<JsonValue>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub definition: Option<JsonValue>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CreatedSchemaObject {
    pub id: String,
    pub object: CreatedObjectKind,
    pub client_key: String,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum CreatedObjectKind {
    Table,
    Field,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SchemaChangeResult {
    pub revision: String,
    pub changed: bool,
    pub created_objects: Vec<CreatedSchemaObject>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct InitialTableResult {
    pub schema: SchemaChangeResult,
    pub table_id: String,
    pub view_id: String,
}

#[derive(Debug, Clone)]
struct PreparedField {
    id: String,
    client_key: String,
    name: String,
    physical_name: String,
    kind: FieldType,
    nullable: bool,
    position: i64,
    settings_json: String,
    relation: Option<RelationFieldMeta>,
    formula: Option<(String, crate::model::FormulaResultType)>,
}

fn parse_i64(value: Option<&str>, fallback: i64, label: &str) -> Result<i64> {
    let Some(value) = value else {
        return Ok(fallback);
    };
    let unsigned = value.strip_prefix('-').unwrap_or(value);
    let canonical = !unsigned.is_empty()
        && unsigned.bytes().all(|byte| byte.is_ascii_digit())
        && (unsigned.len() == 1 || !unsigned.starts_with('0'))
        && value != "-0";
    if !canonical {
        return Err(EidosError::InvalidValue(format!(
            "{label} {value:?} is not a canonical int64 decimal string"
        )));
    }
    value
        .parse()
        .map_err(|_| EidosError::InvalidValue(format!("{label} exceeds int64")))
}

fn settings_json(value: Option<&JsonValue>) -> Result<String> {
    let value = value.cloned().unwrap_or_else(|| serde_json::json!({}));
    if !value.is_object() {
        return Err(EidosError::InvalidValue(
            "field/table settings must be a JSON object".into(),
        ));
    }
    jcs::to_jcs(&value)
}

fn nullable(kind: FieldType, requested: Option<bool>) -> Result<bool> {
    let fixed = match kind {
        FieldType::MultiSelect | FieldType::File | FieldType::Relation => Some(false),
        FieldType::Formula | FieldType::Lookup => Some(true),
        _ => None,
    };
    if let Some(fixed) = fixed {
        if requested.is_some_and(|requested| requested != fixed) {
            return Err(EidosError::InvalidRequest(format!(
                "{} fields have nullable fixed to {fixed}",
                kind.as_str()
            )));
        }
        Ok(fixed)
    } else {
        Ok(requested.unwrap_or(kind != FieldType::Checkbox))
    }
}

fn unsupported_virtual(kind: FieldType) -> Result<()> {
    if matches!(kind, FieldType::Formula | FieldType::Lookup) {
        return Err(EidosError::InvalidRequest(format!(
            "creating {} fields is not supported by the Rust CLI alpha; existing definitions are preserved",
            kind.as_str()
        )));
    }
    Ok(())
}

fn date_check(column: &str) -> String {
    format!(
        "{column} IS NULL OR (length(CAST({column} AS BLOB))=10 AND {column} GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]' AND substr({column},1,4)<>'0000' AND coalesce(strftime('%Y-%m-%d',{column},'+0 days')={column},0))"
    )
}

fn instant_check(column: &str) -> String {
    format!(
        "{column} IS NULL OR (length(CAST({column} AS BLOB))=24 AND {column} GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]T[0-9][0-9]:[0-9][0-9]:[0-9][0-9].[0-9][0-9][0-9]Z' AND substr({column},1,4)<>'0000' AND coalesce(strftime('%Y-%m-%dT%H:%M:%fZ',{column},'+0 seconds')={column},0))"
    )
}

fn uuid_check(column: &str) -> String {
    format!(
        "length(CAST({column} AS BLOB))=36 AND instr({column},char(0))=0 AND substr({column},9,1)='-' AND substr({column},14,1)='-' AND substr({column},15,1)='7' AND substr({column},19,1)='-' AND substr({column},20,1) IN ('8','9','a','b') AND substr({column},24,1)='-' AND lower({column})={column} AND length(CAST(replace({column},'-','') AS BLOB))=32 AND replace({column},'-','') NOT GLOB '*[^0-9a-f]*'"
    )
}

fn column_sql(name: &str, kind: FieldType, nullable: bool) -> Result<String> {
    let column = quote_identifier(name)?;
    let nullability = if nullable { "" } else { " NOT NULL" };
    Ok(match kind {
        FieldType::Text | FieldType::Url | FieldType::Select => {
            format!("{column} TEXT{nullability}")
        }
        FieldType::Number => format!("{column} REAL{nullability}"),
        FieldType::Integer => format!("{column} INTEGER{nullability}"),
        FieldType::Checkbox if !nullable => {
            format!("{column} INTEGER NOT NULL DEFAULT 0 CHECK({column} IN (0,1))")
        }
        FieldType::Checkbox => {
            format!("{column} INTEGER CHECK({column} IS NULL OR {column} IN (0,1))")
        }
        FieldType::Date => {
            format!("{column} TEXT{nullability} CHECK({})", date_check(&column))
        }
        FieldType::Datetime => format!(
            "{column} TEXT{nullability} CHECK({})",
            instant_check(&column)
        ),
        FieldType::MultiSelect | FieldType::File | FieldType::Relation => format!(
            "{column} TEXT NOT NULL DEFAULT '[]' CHECK(json_valid({column}) AND json_type({column})='array')"
        ),
        FieldType::Formula | FieldType::Lookup => {
            return Err(EidosError::InvalidRequest(format!(
                "{} is a virtual field and has no stored column",
                kind.as_str()
            )));
        }
    })
}

fn system_column_sql() -> Vec<String> {
    vec![
        format!(
            "\"_id\" TEXT PRIMARY KEY COLLATE BINARY CHECK({})",
            uuid_check("\"_id\"")
        ),
        format!(
            "\"_created_at\" TEXT NOT NULL CHECK({})",
            instant_check("\"_created_at\"")
        ),
        format!(
            "\"_updated_at\" TEXT NOT NULL CHECK({})",
            instant_check("\"_updated_at\"")
        ),
    ]
}

fn parse_relation(field_id: &str, definition: Option<&JsonValue>) -> Result<RelationFieldMeta> {
    let definition = definition.and_then(JsonValue::as_object).ok_or_else(|| {
        EidosError::InvalidRequest("Relation field requires definition object".into())
    })?;
    let direction = definition
        .get("direction")
        .and_then(JsonValue::as_str)
        .unwrap_or("forward");
    if direction != "forward" {
        return Err(EidosError::InvalidRequest(
            "inverse Relation creation is not supported by the Rust CLI alpha".into(),
        ));
    }
    let target_table_id = definition
        .get("targetTableId")
        .and_then(JsonValue::as_str)
        .ok_or_else(|| {
            EidosError::InvalidRequest("Relation definition requires targetTableId".into())
        })?
        .to_string();
    let cardinality = RelationCardinality::from_spec_str(
        definition
            .get("cardinality")
            .and_then(JsonValue::as_str)
            .unwrap_or("many"),
    )?;
    let on_delete = OnDeletePolicy::from_spec_str(
        definition
            .get("onDelete")
            .and_then(JsonValue::as_str)
            .unwrap_or("restrict"),
    )?;
    Ok(RelationFieldMeta {
        field_id: field_id.to_string(),
        direction: RelationDirection::Forward,
        target_table_id,
        cardinality,
        inverse_of_field_id: None,
        on_delete: Some(on_delete),
    })
}

fn prepare_field(
    field: &NewField,
    index: usize,
    existing_names: &mut Vec<String>,
    runtime_create_table: bool,
) -> Result<PreparedField> {
    if field.client_key.is_empty() {
        return Err(EidosError::InvalidRequest(
            "field clientKey must be non-empty".into(),
        ));
    }
    assert_display_name(&field.name, "Field name")?;
    let formula = if runtime_create_table && field.kind == FieldType::Formula {
        let definition = field
            .definition
            .as_ref()
            .ok_or_else(|| EidosError::InvalidRequest("Missing Formula definition".into()))?;
        let source = definition["sourceText"]
            .as_str()
            .ok_or_else(|| EidosError::InvalidRequest("Missing Formula source".into()))?;
        let result = crate::model::FormulaResultType::from_spec_str(
            definition["resultType"].as_str().unwrap_or(""),
        )?;
        Some((source.to_owned(), result))
    } else {
        unsupported_virtual(field.kind)?;
        None
    };
    let folded = sqlite_nocase(&field.name);
    if existing_names
        .iter()
        .any(|name| sqlite_nocase(name) == folded)
    {
        return Err(EidosError::AlreadyExists(format!(
            "duplicate Field name {:?}",
            field.name
        )));
    }
    let id = generate_uuidv7();
    let physical_name = field.name.clone();
    existing_names.push(field.name.clone());
    let relation = if field.kind == FieldType::Relation {
        Some(parse_relation(&id, field.definition.as_ref())?)
    } else {
        if field.definition.is_some() && formula.is_none() {
            return Err(EidosError::InvalidRequest(format!(
                "{} field must not carry definition",
                field.kind.as_str()
            )));
        }
        None
    };
    Ok(PreparedField {
        id,
        client_key: field.client_key.clone(),
        name: field.name.clone(),
        physical_name,
        kind: field.kind,
        nullable: nullable(field.kind, field.nullable)?,
        position: parse_i64(field.position.as_deref(), index as i64, "field position")?,
        settings_json: settings_json(field.settings.as_ref())?,
        relation,
        formula,
    })
}

fn check_revision(conn: &Connection, expected: Option<&str>) -> Result<(i64, String)> {
    let meta = load_file_meta(conn)?;
    if let Some(expected) = expected {
        let parsed = parse_i64(Some(expected), 0, "expectedRevision")?;
        if parsed < 0 {
            return Err(EidosError::InvalidValue(
                "expectedRevision must be non-negative".into(),
            ));
        }
        if parsed != meta.revision {
            return Err(EidosError::StaleRevision {
                current_revision: meta.revision.to_string(),
            });
        }
    }
    Ok((meta.revision, meta.file_id))
}

fn insert_field_meta(
    conn: &Connection,
    table_id: &str,
    field: &PreparedField,
    instant: &str,
) -> Result<()> {
    conn.execute(
        "INSERT INTO eidos__fields(id,table_id,name,physical_name,type,system_role,nullable,position,settings_json,created_at,updated_at) VALUES(?,?,?,?,?,NULL,?,?,?,?,?)",
        rusqlite::params![
            field.id,
            table_id,
            field.name,
            field.formula.is_none().then_some(&field.physical_name),
            field.kind.as_str(),
            i64::from(field.nullable),
            field.position,
            field.settings_json,
            instant,
            instant,
        ],
    )?;
    if let Some((source, result)) = &field.formula {
        conn.execute(
            "INSERT INTO eidos__formula_fields(field_id,source_text,result_type) VALUES(?,?,?)",
            rusqlite::params![field.id, source, result.as_str()],
        )?;
    }
    if let Some(relation) = &field.relation {
        conn.execute(
            "INSERT INTO eidos__relation_fields(field_id,direction,target_table_id,cardinality,inverse_of_field_id,on_delete) VALUES(?,'forward',?,?,NULL,?)",
            rusqlite::params![
                relation.field_id,
                relation.target_table_id,
                relation.cardinality.as_str(),
                relation.on_delete.map(OnDeletePolicy::as_str),
            ],
        )?;
    }
    Ok(())
}

fn install_relation_triggers(
    conn: &Connection,
    field: &PreparedField,
    source_table: &TableMeta,
    tables: &[TableMeta],
) -> Result<()> {
    let Some(definition) = &field.relation else {
        return Ok(());
    };
    let target = tables
        .iter()
        .find(|table| table.id == definition.target_table_id)
        .ok_or_else(|| {
            EidosError::NotFound(format!(
                "Relation target table {}",
                definition.target_table_id
            ))
        })?;
    for statement in relation::relation_triggers_sql(
        definition,
        &source_table.physical_name,
        &field.physical_name,
        &target.physical_name,
    )? {
        conn.execute_batch(&statement)?;
    }
    Ok(())
}

fn label_compatible(field: &PreparedField) -> bool {
    matches!(
        field.kind,
        FieldType::Text
            | FieldType::Number
            | FieldType::Integer
            | FieldType::Checkbox
            | FieldType::Date
            | FieldType::Datetime
            | FieldType::Url
            | FieldType::Select
    )
}

struct CreateTableInput<'a> {
    client_key: &'a str,
    name: &'a str,
    position: Option<&'a str>,
    settings: Option<&'a JsonValue>,
    fields: &'a [NewField],
    label_field_client_key: Option<&'a str>,
    runtime: bool,
}

fn create_table(
    conn: &Connection,
    input: CreateTableInput<'_>,
    instant: &str,
) -> Result<Vec<CreatedSchemaObject>> {
    let CreateTableInput {
        client_key,
        name,
        position,
        settings,
        fields,
        label_field_client_key,
        runtime,
    } = input;
    if client_key.is_empty() {
        return Err(EidosError::InvalidRequest(
            "table clientKey must be non-empty".into(),
        ));
    }
    assert_table_name(name)?;
    let mut client_keys = HashSet::new();
    for field in fields {
        if !client_keys.insert(field.client_key.as_str()) {
            return Err(EidosError::InvalidRequest(format!(
                "duplicate field clientKey {:?}",
                field.client_key
            )));
        }
        if field.kind == FieldType::Relation {
            return Err(EidosError::InvalidRequest(
                "Relation fields cannot be created inside create-table; create the table first, then use create-field"
                    .into(),
            ));
        }
    }
    let tables = load_tables(conn)?;
    let folded = sqlite_nocase(name);
    if tables
        .iter()
        .any(|table| sqlite_nocase(&table.name) == folded)
    {
        return Err(EidosError::AlreadyExists(format!(
            "Duplicate Table name {name:?}"
        )));
    }
    let table_id = generate_uuidv7();
    let table_physical = name.to_string();
    let row_id = generate_uuidv7();
    let created_id = generate_uuidv7();
    let updated_id = generate_uuidv7();
    let mut existing_fields = vec![
        "_id".to_string(),
        "_created_at".to_string(),
        "_updated_at".to_string(),
    ];
    let prepared = fields
        .iter()
        .enumerate()
        .map(|(index, field)| prepare_field(field, index, &mut existing_fields, runtime))
        .collect::<Result<Vec<_>>>()?;
    let label_field_id = if let Some(client_key) = label_field_client_key {
        let field = prepared
            .iter()
            .find(|field| field.client_key == client_key)
            .ok_or_else(|| {
                EidosError::InvalidRequest(format!(
                    "labelFieldClientKey {client_key:?} does not identify a supplied field"
                ))
            })?;
        if !label_compatible(field) && field.formula.is_none() {
            return Err(EidosError::InvalidRequest(format!(
                "field {:?} cannot be a record label",
                field.name
            )));
        }
        field.id.clone()
    } else if runtime {
        row_id.clone()
    } else {
        prepared
            .iter()
            .find(|field| label_compatible(field))
            .map(|field| field.id.clone())
            .unwrap_or_else(|| row_id.clone())
    };
    let mut definitions = system_column_sql();
    for field in prepared.iter().filter(|f| f.formula.is_none()) {
        definitions.push(column_sql(
            &field.physical_name,
            field.kind,
            field.nullable,
        )?);
    }
    conn.execute_batch(&format!(
        "CREATE TABLE {} ({}) STRICT, WITHOUT ROWID",
        quote_identifier(&table_physical)?,
        definitions.join(", ")
    ))?;
    let table_position = parse_i64(position, tables.len() as i64, "table position")?;
    conn.execute(
        "INSERT INTO eidos__tables(id,name,physical_name,label_field_id,position,settings_json,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?)",
        rusqlite::params![
            table_id,
            name,
            table_physical,
            label_field_id,
            table_position,
            settings_json(settings)?,
            instant,
            instant,
        ],
    )?;
    for (id, name, field_type, role, position) in [
        (&row_id, "_id", "text", SystemRole::RowId, -3_i64),
        (
            &created_id,
            "_created_at",
            "datetime",
            SystemRole::CreatedTime,
            -2_i64,
        ),
        (
            &updated_id,
            "_updated_at",
            "datetime",
            SystemRole::UpdatedTime,
            -1_i64,
        ),
    ] {
        conn.execute(
            "INSERT INTO eidos__fields(id,table_id,name,physical_name,type,system_role,nullable,position,settings_json,created_at,updated_at) VALUES(?,?,?,?,?,?,0,?,'{}',?,?)",
            rusqlite::params![id, table_id, name, name, field_type, role.as_str(), position, instant, instant],
        )?;
    }
    for field in &prepared {
        insert_field_meta(conn, &table_id, field, instant)?;
    }
    conn.execute_batch(&relation::row_id_immutable_trigger_sql(
        &table_id,
        &table_physical,
    )?)?;
    crate::view_row_order::ensure_view_row_order_trigger_for_table(
        conn,
        &table_id,
        &table_physical,
    )?;
    let mut created = vec![CreatedSchemaObject {
        id: table_id,
        object: CreatedObjectKind::Table,
        client_key: client_key.to_string(),
    }];
    created.extend(prepared.into_iter().map(|field| CreatedSchemaObject {
        id: field.id,
        object: CreatedObjectKind::Field,
        client_key: field.client_key,
    }));
    Ok(created)
}

fn is_fs_meta(table: &TableMeta) -> bool {
    serde_json::from_str::<JsonValue>(&table.settings_json)
        .is_ok_and(|v| v["vtabModule"] == "fs_meta")
}

// Keep the original module options (including ignore and namespace) when
// rebuilding a catalog. Only the quoted fields argument is replaced.
fn rebuild_fs_meta(conn: &Connection, table: &TableMeta) -> Result<()> {
    let name = quote_identifier(&table.physical_name)?;
    let sql: String = conn.query_row(
        "SELECT sql FROM sqlite_master WHERE type='table' AND name=?",
        [&table.physical_name],
        |r| r.get(0),
    )?;
    let invalid = || EidosError::InvalidSchema("Invalid fs_meta virtual table declaration".into());
    let (_, args) = sql
        .rsplit_once(" USING fs_meta(")
        .or_else(|| sql.split_once(" using fs_meta("))
        .ok_or_else(invalid)?;
    let mut input = args
        .trim_end()
        .strip_suffix(')')
        .ok_or_else(invalid)?
        .trim();
    let mut options = Vec::new();
    while !input.is_empty() {
        let (key, raw) = input.split_once('=').ok_or_else(invalid)?;
        let key = key.trim();
        if !key.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'_') || key.is_empty() {
            return Err(invalid());
        }
        let mut chars = raw.trim_start().char_indices().peekable();
        let (_, quote) = chars.next().ok_or_else(invalid)?;
        if !matches!(quote, '\'' | '"') {
            return Err(invalid());
        }
        let mut value = String::new();
        let end = loop {
            let (pos, ch) = chars.next().ok_or_else(invalid)?;
            if ch == quote {
                if chars.peek().is_some_and(|(_, c)| *c == quote) {
                    chars.next();
                } else {
                    break pos + 1;
                }
            }
            value.push(ch);
        };
        if !key.eq_ignore_ascii_case("fields") {
            options.push(format!("{key}='{}'", value.replace('\'', "''")));
        }
        let remaining = raw.trim_start()[end..].trim_start();
        if remaining.is_empty() {
            break;
        }
        input = remaining
            .strip_prefix(',')
            .ok_or_else(invalid)?
            .trim_start();
    }
    let mut columns = Vec::new();
    for field in load_fields(conn)?
        .into_iter()
        .filter(|f| f.table_id == table.id && f.system_role.is_none())
    {
        let settings: JsonValue =
            serde_json::from_str(&field.settings_json).map_err(|_| invalid())?;
        let Some(column) = field.physical_name else {
            continue;
        };
        if settings["isSystem"] == true
            || [
                "_id",
                "id",
                "name",
                "extension",
                "size",
                "_created_at",
                "_updated_at",
                "mtime",
                "path",
                "is_dir",
                "file",
                "mimetype",
                "mime_type",
            ]
            .contains(&column.to_ascii_lowercase().as_str())
        {
            continue;
        }
        let ty = match field.field_type {
            FieldType::Integer | FieldType::Checkbox => "INTEGER",
            FieldType::Number => "REAL",
            _ => "TEXT",
        };
        columns.push(serde_json::json!({"name":column,"type":ty,"key":settings["vtabStorageKey"].as_str().unwrap_or(&column)}));
    }
    let fields = jcs::to_jcs(&JsonValue::Array(columns))?;
    options.push(format!("fields='{}'", fields.replace('\'', "''")));
    conn.execute(&format!("DROP TABLE {name}"), [])?;
    conn.execute(
        &format!(
            "CREATE VIRTUAL TABLE {name} USING fs_meta({})",
            options.join(",")
        ),
        [],
    )?;
    Ok(())
}

fn create_field(
    conn: &Connection,
    table_id: &str,
    field: &NewField,
    instant: &str,
) -> Result<Vec<CreatedSchemaObject>> {
    let tables = load_tables(conn)?;
    let table = tables
        .iter()
        .find(|table| table.id == table_id)
        .ok_or_else(|| EidosError::NotFound(format!("table {table_id}")))?;
    let all_fields = load_fields(conn)?;
    let table_fields: Vec<FieldMeta> = all_fields
        .into_iter()
        .filter(|field| field.table_id == table_id)
        .collect();
    let mut existing = table_fields
        .iter()
        .map(|field| field.name.clone())
        .collect();
    let mut prepared = prepare_field(field, table_fields.len(), &mut existing, false)?;
    if prepared.relation.as_ref().is_some_and(|r| {
        is_fs_meta(table)
            || tables
                .iter()
                .any(|t| t.id == r.target_table_id && is_fs_meta(t))
    }) {
        return Err(EidosError::Forbidden(
            "Relations require ordinary tables".into(),
        ));
    }
    if prepared.relation.is_some()
        && !tables
            .iter()
            .any(|table| Some(&table.id) == prepared.relation.as_ref().map(|r| &r.target_table_id))
    {
        return Err(EidosError::NotFound("Relation target table".into()));
    }
    let rows: i64 = conn.query_row(
        &format!(
            "SELECT COUNT(*) FROM {}",
            quote_identifier(&table.physical_name)?
        ),
        [],
        |row| row.get(0),
    )?;
    if rows > 0
        && !prepared.nullable
        && !matches!(
            prepared.kind,
            FieldType::Checkbox | FieldType::MultiSelect | FieldType::File | FieldType::Relation
        )
    {
        return Err(EidosError::Forbidden(format!(
            "cannot add non-nullable field {:?} to a non-empty table without an explicit conversion",
            prepared.name
        )));
    }
    if field.position.is_none() {
        prepared.position = table_fields
            .iter()
            .filter(|field| field.system_role.is_none())
            .map(|field| field.position)
            .max()
            .unwrap_or(-1)
            + 1;
    }
    if is_fs_meta(table) {
        let mut settings: JsonValue = serde_json::from_str(&prepared.settings_json)
            .map_err(|e| EidosError::InvalidSchema(e.to_string()))?;
        settings["vtabStorageKey"] = JsonValue::String(prepared.name.clone());
        prepared.settings_json = jcs::to_jcs(&settings)?;
        insert_field_meta(conn, table_id, &prepared, instant)?;
        rebuild_fs_meta(conn, table)?;
    } else {
        conn.execute_batch(&format!(
            "ALTER TABLE {} ADD COLUMN {}",
            quote_identifier(&table.physical_name)?,
            column_sql(&prepared.physical_name, prepared.kind, prepared.nullable)?
        ))?;
        insert_field_meta(conn, table_id, &prepared, instant)?;
    }
    install_relation_triggers(conn, &prepared, table, &tables)?;
    conn.execute(
        "UPDATE eidos__tables SET updated_at=? WHERE id=?",
        rusqlite::params![instant, table_id],
    )?;
    Ok(vec![CreatedSchemaObject {
        id: prepared.id,
        object: CreatedObjectKind::Field,
        client_key: prepared.client_key,
    }])
}

fn field_by_id(conn: &Connection, field_id: &str) -> Result<FieldMeta> {
    load_fields(conn)?
        .into_iter()
        .find(|field| field.id == field_id)
        .ok_or_else(|| EidosError::NotFound(format!("field {field_id}")))
}

fn table_by_id(conn: &Connection, table_id: &str) -> Result<TableMeta> {
    load_tables(conn)?
        .into_iter()
        .find(|table| table.id == table_id)
        .ok_or_else(|| EidosError::NotFound(format!("table {table_id}")))
}

fn rename_table(conn: &Connection, table_id: &str, name: &str, instant: &str) -> Result<bool> {
    assert_table_name(name)?;
    let table = table_by_id(conn, table_id)?;
    if table.name == name {
        return Ok(false);
    }
    let tables = load_tables(conn)?;
    let folded = sqlite_nocase(name);
    if tables
        .iter()
        .any(|other| other.id != table_id && sqlite_nocase(&other.name) == folded)
    {
        return Err(EidosError::AlreadyExists(format!(
            "Duplicate Table name {name:?}"
        )));
    }
    let physical = name.to_string();
    if physical != table.physical_name {
        if sqlite_nocase(&physical) == sqlite_nocase(&table.physical_name) {
            let occupied = {
                let mut statement = conn.prepare("SELECT name FROM sqlite_schema")?;
                statement
                    .query_map([], |row| row.get::<_, String>(0))?
                    .collect::<std::result::Result<HashSet<_>, _>>()?
            };
            let base = format!("eidos__rename_table__{}", table_id.replace('-', ""));
            let mut temporary = base.clone();
            let mut suffix = 0_u64;
            while occupied
                .iter()
                .any(|name| sqlite_nocase(name) == sqlite_nocase(&temporary))
            {
                suffix += 1;
                temporary = format!("{base}__{suffix}");
            }
            conn.execute_batch(&format!(
                "ALTER TABLE {} RENAME TO {}; ALTER TABLE {} RENAME TO {}",
                quote_identifier(&table.physical_name)?,
                quote_identifier(&temporary)?,
                quote_identifier(&temporary)?,
                quote_identifier(&physical)?
            ))?;
        } else {
            conn.execute_batch(&format!(
                "ALTER TABLE {} RENAME TO {}",
                quote_identifier(&table.physical_name)?,
                quote_identifier(&physical)?
            ))?;
        }
    }
    conn.execute(
        "UPDATE eidos__tables SET name=?,physical_name=?,updated_at=? WHERE id=?",
        rusqlite::params![name, physical, instant, table_id],
    )?;
    if physical != table.physical_name {
        crate::view_row_order::recreate_view_row_order_trigger_for_table(
            conn, table_id, &physical,
        )?;
    }
    Ok(true)
}

fn rename_field(conn: &Connection, field_id: &str, name: &str, instant: &str) -> Result<bool> {
    assert_display_name(name, "Field name")?;
    let field = field_by_id(conn, field_id)?;
    if field.system_role.is_some() {
        return Err(EidosError::Forbidden(
            "system fields cannot be renamed".into(),
        ));
    }
    if field.name == name {
        return Ok(false);
    }
    if is_fs_meta(&table_by_id(conn, &field.table_id)?) {
        return Err(EidosError::Forbidden(
            "File metadata fields cannot be renamed".into(),
        ));
    }
    let fields = load_fields(conn)?;
    let folded = sqlite_nocase(name);
    if fields.iter().any(|other| {
        other.table_id == field.table_id
            && other.id != field_id
            && sqlite_nocase(&other.name) == folded
    }) {
        return Err(EidosError::AlreadyExists(format!(
            "duplicate Field name {name:?}"
        )));
    }
    for formula in crate::model::load_formula_fields(conn)? {
        if fields
            .iter()
            .any(|f| f.table_id == field.table_id && f.id == formula.field_id)
            && let Some(next) = renamed_formula_source(&formula.source_text, &field.name, name)?
        {
            conn.execute(
                "UPDATE eidos__formula_fields SET source_text=? WHERE field_id=?",
                rusqlite::params![next, formula.field_id],
            )?;
        }
    }
    let table = table_by_id(conn, &field.table_id)?;
    let physical = field
        .physical_name
        .as_ref()
        .map(|old| (old.clone(), name.to_string()));
    if let Some((old, new)) = &physical
        && old != new
    {
        conn.execute_batch(&format!(
            "ALTER TABLE {} RENAME COLUMN {} TO {}",
            quote_identifier(&table.physical_name)?,
            quote_identifier(old)?,
            quote_identifier(new)?
        ))?;
    }
    conn.execute(
        "UPDATE eidos__fields SET name=?,physical_name=coalesce(?,physical_name),updated_at=? WHERE id=?",
        rusqlite::params![name, physical.as_ref().map(|(_, new)| new), instant, field_id],
    )?;
    conn.execute(
        "UPDATE eidos__tables SET updated_at=? WHERE id=?",
        rusqlite::params![instant, field.table_id],
    )?;
    Ok(true)
}

/// Quoted identifiers are field references. Strings and escaped quotes must
/// survive a display-name change verbatim.
pub use crate::formula_source::rename_reference as renamed_formula_source;

fn delete_table(conn: &Connection, table_id: &str) -> Result<()> {
    let table = table_by_id(conn, table_id)?;
    let meta = load_file_meta(conn)?;
    if meta.default_table_id.as_deref() == Some(table_id) {
        return Err(EidosError::Forbidden(
            "clear or change defaultTableId before deleting its table".into(),
        ));
    }
    if load_relation_fields(conn)?
        .iter()
        .any(|relation| relation.target_table_id == table_id)
    {
        return Err(EidosError::Forbidden(
            "cannot delete a table targeted by a Relation field".into(),
        ));
    }
    conn.execute_batch(&format!(
        "DROP TABLE {}",
        quote_identifier(&table.physical_name)?
    ))?;
    conn.execute("DELETE FROM eidos__tables WHERE id=?", [table_id])?;
    Ok(())
}

fn label_field_allowed(field: &FieldMeta) -> bool {
    field.system_role == Some(SystemRole::RowId)
        || matches!(
            field.field_type,
            FieldType::Text
                | FieldType::Number
                | FieldType::Integer
                | FieldType::Checkbox
                | FieldType::Date
                | FieldType::Datetime
                | FieldType::Url
                | FieldType::Select
                | FieldType::Formula
        )
}

pub fn view_query_uses_field(node: &JsonValue, id: &str) -> bool {
    match node {
        JsonValue::Object(obj) => {
            ["field", "fieldId"]
                .iter()
                .any(|k| obj.get(*k).and_then(JsonValue::as_str) == Some(id))
                || ["sort", "filter", "args", "arg", "children"]
                    .iter()
                    .any(|k| {
                        obj.get(*k)
                            .is_some_and(|child| view_query_uses_field(child, id))
                    })
        }
        JsonValue::Array(nodes) => nodes.iter().any(|child| view_query_uses_field(child, id)),
        _ => false,
    }
}

fn delete_field(
    conn: &Connection,
    field_id: &str,
    replacement_label_field_id: Option<&str>,
    instant: &str,
) -> Result<()> {
    let field = field_by_id(conn, field_id)?;
    if field.system_role.is_some() {
        return Err(EidosError::Forbidden(
            "system fields cannot be deleted".into(),
        ));
    }
    let table = table_by_id(conn, &field.table_id)?;
    if table.label_field_id == field_id {
        let replacement_id = replacement_label_field_id.ok_or_else(|| {
            EidosError::Forbidden(
                "deleting the record-label field requires replacementLabelFieldId".into(),
            )
        })?;
        let replacement = field_by_id(conn, replacement_id)?;
        if replacement.id == field.id
            || replacement.table_id != field.table_id
            || !label_field_allowed(&replacement)
        {
            return Err(EidosError::InvalidRequest(
                "replacement label field must be a compatible field in the same table".into(),
            ));
        }
        conn.execute(
            "UPDATE eidos__tables SET label_field_id=?,updated_at=? WHERE id=?",
            rusqlite::params![replacement_id, instant, field.table_id],
        )?;
    }
    let dependency: Option<String> = conn
        .query_row(
            "SELECT 'inverse relation' FROM eidos__relation_fields WHERE inverse_of_field_id=? UNION ALL SELECT 'lookup' FROM eidos__lookup_fields WHERE relation_field_id=? OR target_field_id=? LIMIT 1",
            rusqlite::params![field_id, field_id, field_id],
            |row| row.get(0),
        )
        .optional()?;
    if let Some(dependency) = dependency {
        return Err(EidosError::Forbidden(format!(
            "field is referenced by a {dependency} definition"
        )));
    }
    for view in load_views(conn)?
        .iter()
        .filter(|v| v.table_id == field.table_id)
    {
        let parse = |raw: &str| {
            serde_json::from_str::<JsonValue>(raw)
                .map_err(|e| EidosError::InvalidSchema(e.to_string()))
        };
        if view_query_uses_field(&parse(&view.query_json)?, field_id) {
            return Err(EidosError::Forbidden(
                "field is referenced by a saved View query".into(),
            ));
        }
        let mut layout = parse(&view.layout_json)?;
        for key in ["cardFields", "fieldOrder", "hiddenFields"] {
            if let Some(values) = layout.get_mut(key).and_then(JsonValue::as_array_mut) {
                values.retain(|v| v.as_str() != Some(field_id));
            }
        }
        for key in ["coverField", "groupField", "dateField"] {
            if layout[key].as_str() == Some(field_id) {
                layout[key] = JsonValue::Null;
            }
        }
        if let Some(widths) = layout
            .get_mut("fieldWidths")
            .and_then(JsonValue::as_object_mut)
        {
            widths.remove(field_id);
        }
        let next = jcs::to_jcs(&layout)?;
        if next != view.layout_json {
            conn.execute(
                "UPDATE eidos__views SET layout_json=?,updated_at=? WHERE id=?",
                rusqlite::params![next, instant, view.id],
            )?;
        }
    }
    let mut settings: JsonValue = serde_json::from_str(&table.settings_json)
        .map_err(|e| EidosError::InvalidSchema(e.to_string()))?;
    if settings["contentFieldId"].as_str() == Some(field_id) {
        if let Some(object) = settings.as_object_mut() {
            object.remove("contentFieldId");
        }
        conn.execute(
            "UPDATE eidos__tables SET settings_json=?,updated_at=? WHERE id=?",
            rusqlite::params![jcs::to_jcs(&settings)?, instant, table.id],
        )?;
    }
    if field.field_type == FieldType::Relation {
        for statement in relation::relation_drop_triggers_sql(field_id)? {
            conn.execute_batch(&statement)?;
        }
    }
    if let Some(physical) = &field.physical_name
        && !is_fs_meta(&table)
    {
        conn.execute_batch(&format!(
            "ALTER TABLE {} DROP COLUMN {}",
            quote_identifier(&table.physical_name)?,
            quote_identifier(physical)?
        ))?;
    }
    conn.execute("DELETE FROM eidos__fields WHERE id=?", [field_id])?;
    if is_fs_meta(&table) {
        rebuild_fs_meta(conn, &table)?;
        if let Some(physical) = field.physical_name.as_deref() {
            let settings: JsonValue = serde_json::from_str(&field.settings_json)
                .map_err(|e| EidosError::InvalidSchema(e.to_string()))?;
            let key = settings["vtabStorageKey"].as_str().unwrap_or(physical);
            conn.execute(
                &format!(
                    "UPDATE {} SET __fs_meta_remove_key=?",
                    quote_identifier(&table.physical_name)?
                ),
                [key],
            )?;
        }
    }
    conn.execute(
        "UPDATE eidos__tables SET updated_at=? WHERE id=?",
        rusqlite::params![instant, field.table_id],
    )?;
    Ok(())
}

/// Apply one leaf of an enclosing schema mutation. The caller owns the
/// transaction, final foreign-key check and single revision increment.
pub fn apply_schema_leaf(
    conn: &Connection,
    change: &SchemaLeafChange,
    instant: &str,
) -> Result<(bool, Vec<CreatedSchemaObject>)> {
    apply_leaf(conn, change, instant, false)
}

pub fn apply_runtime_schema_leaf(
    conn: &Connection,
    change: &SchemaLeafChange,
    instant: &str,
) -> Result<(bool, Vec<CreatedSchemaObject>)> {
    apply_leaf(conn, change, instant, true)
}

fn apply_leaf(
    conn: &Connection,
    change: &SchemaLeafChange,
    instant: &str,
    runtime: bool,
) -> Result<(bool, Vec<CreatedSchemaObject>)> {
    debug_assert!(!conn.is_autocommit());
    match change {
        SchemaLeafChange::CreateTable {
            client_key,
            name,
            position,
            settings,
            fields,
            label_field_client_key,
        } => Ok((
            true,
            create_table(
                conn,
                CreateTableInput {
                    client_key,
                    name,
                    position: position.as_deref(),
                    settings: settings.as_ref(),
                    fields,
                    label_field_client_key: label_field_client_key.as_deref(),
                    runtime,
                },
                instant,
            )?,
        )),
        SchemaLeafChange::CreateField { table_id, field } => {
            Ok((true, create_field(conn, table_id, field, instant)?))
        }
        SchemaLeafChange::RenameTable { table_id, name } => {
            Ok((rename_table(conn, table_id, name, instant)?, Vec::new()))
        }
        SchemaLeafChange::RenameField { field_id, name } => {
            Ok((rename_field(conn, field_id, name, instant)?, Vec::new()))
        }
        SchemaLeafChange::DeleteTable { table_id } => {
            delete_table(conn, table_id)?;
            Ok((true, Vec::new()))
        }
        SchemaLeafChange::DeleteField {
            field_id,
            replacement_label_field_id,
        } => {
            delete_field(
                conn,
                field_id,
                replacement_label_field_id.as_deref(),
                instant,
            )?;
            Ok((true, Vec::new()))
        }
        SchemaLeafChange::SetFileTitle { title } => {
            assert_display_name(title, "File title")?;
            let meta = load_file_meta(conn)?;
            if meta.title == *title {
                Ok((false, Vec::new()))
            } else {
                conn.execute(
                    "UPDATE eidos__meta SET title=? WHERE singleton=1",
                    [title.as_str()],
                )?;
                Ok((true, Vec::new()))
            }
        }
        SchemaLeafChange::SetDefaultTable { table_id } => {
            if let Some(table_id) = table_id {
                table_by_id(conn, table_id)?;
            }
            let meta = load_file_meta(conn)?;
            if meta.default_table_id == *table_id {
                Ok((false, Vec::new()))
            } else {
                conn.execute(
                    "UPDATE eidos__meta SET default_table_id=? WHERE singleton=1",
                    [table_id],
                )?;
                Ok((true, Vec::new()))
            }
        }
    }
}

pub fn ensure_foreign_keys(conn: &Connection) -> Result<()> {
    let mut statement = conn.prepare("PRAGMA foreign_key_check")?;
    if statement.query([])?.next()?.is_some() {
        return Err(EidosError::InvalidSchema(
            "schema change would leave a foreign-key violation".into(),
        ));
    }
    Ok(())
}

fn run_change(
    conn: &mut Connection,
    change: &SchemaLeafChange,
    expected_revision: Option<&str>,
    commit: bool,
) -> Result<SchemaChangeResult> {
    let tx = conn.transaction_with_behavior(TransactionBehavior::Immediate)?;
    let result = apply_schema_change_in_transaction(&tx, change, expected_revision)?;
    if commit && result.changed {
        tx.commit()?;
    } else {
        tx.rollback()?;
    }
    Ok(result)
}

/// Apply a schema change inside the caller's write transaction.
pub fn apply_schema_change_in_transaction(
    tx: &rusqlite::Transaction<'_>,
    change: &SchemaLeafChange,
    expected_revision: Option<&str>,
) -> Result<SchemaChangeResult> {
    let (current_revision, _) = check_revision(tx, expected_revision)?;
    let instant = now_instant();
    let (changed, created_objects) = apply_schema_leaf(tx, change, &instant)?;
    let revision = if changed {
        ensure_foreign_keys(tx)?;
        ddl::increment_revision(tx, &instant)?
    } else {
        current_revision
    };
    Ok(SchemaChangeResult {
        revision: revision.to_string(),
        changed,
        created_objects,
    })
}

pub fn apply_schema_change(
    conn: &mut Connection,
    change: &SchemaLeafChange,
    expected_revision: Option<&str>,
) -> Result<SchemaChangeResult> {
    run_change(conn, change, expected_revision, true)
}

/// Initializes a fresh Eidos File with one Table, makes it the File default,
/// and creates its first Grid View as one canonical revision.
///
/// This is the product-level composition used by `eidos create --table`. It
/// deliberately does not change the semantics of the public `create-table`
/// schema operation, which never chooses a default Table or creates a View.
pub fn apply_initial_table(
    conn: &mut Connection,
    change: &SchemaLeafChange,
) -> Result<InitialTableResult> {
    if !matches!(change, SchemaLeafChange::CreateTable { .. }) {
        return Err(EidosError::InvalidRequest(
            "initial table operation must be create-table".into(),
        ));
    }

    let tx = conn.transaction_with_behavior(TransactionBehavior::Immediate)?;
    let meta = load_file_meta(&tx)?;
    if meta.revision != 0
        || meta.default_table_id.is_some()
        || !load_tables(&tx)?.is_empty()
        || !load_views(&tx)?.is_empty()
    {
        return Err(EidosError::InvalidRequest(
            "initial table requires a fresh Eidos File at revision 0".into(),
        ));
    }

    let instant = now_instant();
    let (changed, created_objects) = apply_schema_leaf(&tx, change, &instant)?;
    let table_id = created_objects
        .iter()
        .find(|object| object.object == CreatedObjectKind::Table)
        .map(|object| object.id.clone())
        .ok_or_else(|| EidosError::InvalidSchema("create-table returned no Table ID".into()))?;
    tx.execute(
        "UPDATE eidos__meta SET default_table_id=? WHERE singleton=1",
        [&table_id],
    )?;

    let view_id = generate_uuidv7();
    tx.execute(
        "INSERT INTO eidos__views(
           id,table_id,name,type,query_json,layout_json,position,created_at,updated_at
         ) VALUES(?,?,'Grid','grid','{}','{}',0,?,?)",
        rusqlite::params![view_id, table_id, instant, instant],
    )?;
    ensure_foreign_keys(&tx)?;
    let revision = ddl::increment_revision(&tx, &instant)?;
    tx.commit()?;

    Ok(InitialTableResult {
        schema: SchemaChangeResult {
            revision: revision.to_string(),
            changed,
            created_objects,
        },
        table_id,
        view_id,
    })
}

/// Execute the exact schema operation inside an IMMEDIATE transaction and
/// roll it back. The returned revision is the revision that a real apply would
/// produce if the base revision remains unchanged.
pub fn preview_schema_change(
    conn: &mut Connection,
    change: &SchemaLeafChange,
    expected_revision: Option<&str>,
) -> Result<SchemaChangeResult> {
    run_change(conn, change, expected_revision, false)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn text_field(client_key: &str, name: &str) -> NewField {
        NewField {
            client_key: client_key.into(),
            name: name.into(),
            kind: FieldType::Text,
            position: None,
            nullable: Some(false),
            settings: None,
            definition: None,
        }
    }

    #[test]
    fn create_table_preview_rolls_back_and_apply_commits() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("schema.eidos");
        ddl::create_eidos_file(&path, Some("Schema")).unwrap();
        let mut conn = Connection::open(path).unwrap();
        ddl::configure_connection(&conn).unwrap();
        let change = SchemaLeafChange::CreateTable {
            client_key: "t".into(),
            name: "Tasks".into(),
            position: None,
            settings: None,
            fields: vec![text_field("title", "Title")],
            label_field_client_key: Some("title".into()),
        };
        let preview = preview_schema_change(&mut conn, &change, Some("0")).unwrap();
        assert!(preview.changed);
        assert_eq!(preview.revision, "1");
        assert!(load_tables(&conn).unwrap().is_empty());

        let result = apply_schema_change(&mut conn, &change, Some("0")).unwrap();
        assert_eq!(result.revision, "1");
        assert_eq!(load_tables(&conn).unwrap()[0].name, "Tasks");
    }

    #[test]
    fn schema_wire_round_trip() {
        let text = r#"{"kind":"create-table","clientKey":"t1","name":"Tasks","fields":[{"clientKey":"f1","name":"Title","kind":"text"}],"labelFieldClientKey":"f1"}"#;
        let change: SchemaLeafChange = serde_json::from_str(text).unwrap();
        assert_eq!(serde_json::to_string(&change).unwrap(), text);
    }

    #[test]
    fn table_names_are_direct_unique_and_non_reserved() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("names.eidos");
        ddl::create_eidos_file(&path, Some("Names")).unwrap();
        let mut conn = Connection::open(path).unwrap();
        ddl::configure_connection(&conn).unwrap();
        let table = |client_key: &str, name: &str| SchemaLeafChange::CreateTable {
            client_key: client_key.into(),
            name: name.into(),
            position: None,
            settings: None,
            fields: vec![text_field("title", "Title")],
            label_field_client_key: Some("title".into()),
        };

        apply_schema_change(&mut conn, &table("tasks", "Tasks"), Some("0")).unwrap();
        let duplicate =
            apply_schema_change(&mut conn, &table("duplicate", "tasks"), Some("1")).unwrap_err();
        assert_eq!(duplicate.code(), "already-exists");
        let reserved =
            apply_schema_change(&mut conn, &table("reserved", "EIDOS__Tasks"), Some("1"))
                .unwrap_err();
        assert_eq!(reserved.code(), "invalid-value");

        let table_id = load_tables(&conn).unwrap()[0].id.clone();
        apply_schema_change(
            &mut conn,
            &SchemaLeafChange::RenameTable {
                table_id: table_id.clone(),
                name: "tasks".into(),
            },
            Some("1"),
        )
        .unwrap();
        let renamed = &load_tables(&conn).unwrap()[0];
        assert_eq!(renamed.name, "tasks");
        assert_eq!(renamed.physical_name, "tasks");

        apply_schema_change(
            &mut conn,
            &table("extension-style", "x__vendor__Notes"),
            Some("2"),
        )
        .unwrap();
        assert!(
            load_tables(&conn)
                .unwrap()
                .iter()
                .any(|table| table.name == "x__vendor__Notes" && table.physical_name == table.name)
        );
    }
}
