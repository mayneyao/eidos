//! Row writes implicitly create missing Select/Multi-select options in the
//! same transaction: values and catalog commit or roll back together,
//! existing options are preserved verbatim, and new options take the
//! first unused palette color.

use eidos_file_core::ddl;
use eidos_file_core::model::{FieldType, load_fields, load_tables};
use eidos_file_core::rows::{RowChange, RowMutation, mutate_rows};
use eidos_file_core::schema_ops::{NewField, SchemaLeafChange, apply_schema_change};
use rusqlite::Connection;
use serde_json::{Value, json};

fn field(name: &str, kind: FieldType, settings: Option<Value>) -> NewField {
    NewField {
        client_key: name.to_lowercase(),
        name: name.to_string(),
        kind,
        position: None,
        nullable: None,
        settings,
        definition: None,
    }
}

fn options_of(conn: &Connection, field_name: &str) -> Value {
    let settings: String = conn
        .query_row(
            "SELECT settings_json FROM eidos__fields WHERE name = ?1",
            [field_name],
            |row| row.get(0),
        )
        .unwrap();
    serde_json::from_str::<Value>(&settings).unwrap()["options"].clone()
}

#[test]
fn row_writes_create_missing_select_options_atomically() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("options.eidos");
    ddl::create_eidos_file(&path, Some("Options")).unwrap();
    let mut conn = Connection::open(&path).unwrap();
    ddl::configure_connection(&conn).unwrap();
    apply_schema_change(
        &mut conn,
        &SchemaLeafChange::CreateTable {
            client_key: "t".into(),
            name: "Tasks".into(),
            position: None,
            settings: None,
            fields: vec![
                field("Title", FieldType::Text, None),
                field(
                    "Status",
                    FieldType::Select,
                    Some(json!({"options": [{"name": "Todo", "color": "blue"}]})),
                ),
                field(
                    "Tags",
                    FieldType::MultiSelect,
                    Some(json!({"options": [{"name": "Fresh", "color": "green"}]})),
                ),
            ],
            label_field_client_key: Some("title".into()),
        },
        Some("0"),
    )
    .unwrap();
    let table_id = load_tables(&conn).unwrap()[0].id.clone();
    let fields = load_fields(&conn).unwrap();
    let by_name = |name: &str| {
        fields
            .iter()
            .find(|field| field.name == name)
            .unwrap()
            .id
            .clone()
    };
    let (title, status, tags) = (by_name("Title"), by_name("Status"), by_name("Tags"));

    // Insert names new values for both catalogs in one batch.
    let created = mutate_rows(
        &mut conn,
        &RowMutation {
            table_id: table_id.clone(),
            expected_revision: Some("1".into()),
            changes: vec![RowChange::Create {
                client_key: "row-1".into(),
                values: serde_json::Map::from_iter([
                    (title.clone(), json!("Ship")),
                    (status.clone(), json!("Blocked")),
                    (tags.clone(), json!(["Fresh", "New"])),
                ]),
                placement: None,
            }],
        },
    )
    .unwrap();
    assert!(created.changed);
    assert_eq!(created.revision, "2");
    assert_eq!(
        options_of(&conn, "Status"),
        json!([
            {"name": "Todo", "color": "blue"},
            {"name": "Blocked", "color": "gray"},
        ])
    );
    assert_eq!(
        options_of(&conn, "Tags"),
        json!([
            {"name": "Fresh", "color": "green"},
            {"name": "New", "color": "gray"},
        ])
    );
    let row_id = created.created[0].row_id.clone();

    // Rewriting the same value is a no-op: no duplicate option, no revision.
    let rewritten = mutate_rows(
        &mut conn,
        &RowMutation {
            table_id: table_id.clone(),
            expected_revision: Some("2".into()),
            changes: vec![RowChange::Update {
                row_id: row_id.clone(),
                values: serde_json::Map::from_iter([(status.clone(), json!("Blocked"))]),
            }],
        },
    )
    .unwrap();
    assert!(!rewritten.changed);
    assert_eq!(rewritten.revision, "2");
    assert_eq!(options_of(&conn, "Status").as_array().unwrap().len(), 2);

    // Update to another new name appends the next unused palette color.
    let updated = mutate_rows(
        &mut conn,
        &RowMutation {
            table_id: table_id.clone(),
            expected_revision: Some("2".into()),
            changes: vec![RowChange::Update {
                row_id: row_id.clone(),
                values: serde_json::Map::from_iter([(status.clone(), json!("Doing"))]),
            }],
        },
    )
    .unwrap();
    assert_eq!(updated.revision, "3");
    assert_eq!(
        options_of(&conn, "Status"),
        json!([
            {"name": "Todo", "color": "blue"},
            {"name": "Blocked", "color": "gray"},
            {"name": "Doing", "color": "brown"},
        ])
    );

    // A stale revision rejects the whole batch before any catalog change.
    let stale = mutate_rows(
        &mut conn,
        &RowMutation {
            table_id: table_id.clone(),
            expected_revision: Some("2".into()),
            changes: vec![RowChange::Create {
                client_key: "row-2".into(),
                values: serde_json::Map::from_iter([
                    (title.clone(), json!("Late")),
                    (status.clone(), json!("Ghost")),
                ]),
                placement: None,
            }],
        },
    )
    .unwrap_err();
    assert_eq!(stale.code(), "stale-revision");
    assert_eq!(options_of(&conn, "Status").as_array().unwrap().len(), 3);

    // An invalid sibling change rolls back both the row and its new option.
    let invalid = mutate_rows(
        &mut conn,
        &RowMutation {
            table_id: table_id.clone(),
            expected_revision: Some("3".into()),
            changes: vec![
                RowChange::Create {
                    client_key: "row-3".into(),
                    values: serde_json::Map::from_iter([
                        (title.clone(), json!("Fine")),
                        (status.clone(), json!("Phantom")),
                    ]),
                    placement: None,
                },
                RowChange::Create {
                    client_key: "row-4".into(),
                    values: serde_json::Map::from_iter([
                        (title.clone(), json!("Broken")),
                        (tags.clone(), json!("not-an-array")),
                    ]),
                    placement: None,
                },
            ],
        },
    )
    .unwrap_err();
    assert_eq!(invalid.code(), "invalid-value");
    assert_eq!(options_of(&conn, "Status").as_array().unwrap().len(), 3);
    let rows: i64 = conn
        .query_row("SELECT count(*) FROM Tasks", [], |row| row.get(0))
        .unwrap();
    assert_eq!(rows, 1);

    // Mixed batches append in create-first encounter order on both
    // Runtime implementations, regardless of change order in the request.
    let mixed = mutate_rows(
        &mut conn,
        &RowMutation {
            table_id: table_id.clone(),
            expected_revision: Some("3".into()),
            changes: vec![
                RowChange::Update {
                    row_id: row_id.clone(),
                    values: serde_json::Map::from_iter([(status.clone(), json!("UpdNew"))]),
                },
                RowChange::Create {
                    client_key: "row-5".into(),
                    values: serde_json::Map::from_iter([
                        (title.clone(), json!("Second")),
                        (status.clone(), json!("CreateNew")),
                    ]),
                    placement: None,
                },
            ],
        },
    )
    .unwrap();
    assert_eq!(mixed.revision, "4");
    assert_eq!(
        options_of(&conn, "Status"),
        json!([
            {"name": "Todo", "color": "blue"},
            {"name": "Blocked", "color": "gray"},
            {"name": "Doing", "color": "brown"},
            {"name": "CreateNew", "color": "pink"},
            {"name": "UpdNew", "color": "red"},
        ])
    );
}
