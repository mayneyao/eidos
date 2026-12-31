//! Runtime-level boundaries for implicit Select/Multi-select catalog
//! extension (§11.2): only values explicitly supplied in an ordinary
//! `mutateRows` request extend a catalog. CSV import, create-time
//! defaults (valid or dangling), and creation-query inference never do,
//! and corrupt non-object Field `settings` are rejected rather than
//! overwritten.

use eidos_file_core::ddl;
use eidos_file_core::model::{FieldType, load_fields, load_tables};
use eidos_file_core::query::{FilterNode, RowQuery};
use eidos_file_core::schema_ops::{NewField, SchemaLeafChange, apply_schema_change};
use eidos_file_runtime::{
    CsvImportColumn, CsvImportRequest, RowMutationRequest, RustRuntimeService,
};
use rusqlite::Connection;
use serde_json::{Map, Value, json};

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

struct Fixture {
    _dir: tempfile::TempDir,
    svc: RustRuntimeService,
    table_id: String,
    table_physical: String,
    title_id: String,
    status_id: String,
    status_physical: String,
    tags_id: String,
}

fn setup() -> Fixture {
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
                    Some(json!({
                        "options": [{"name": "Todo", "color": "blue"}],
                        "defaultOption": "Todo",
                    })),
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
    let table = load_tables(&conn).unwrap()[0].clone();
    let fields = load_fields(&conn).unwrap();
    let by_name = |name: &str| fields.iter().find(|f| f.name == name).unwrap().clone();
    let (title, status, tags) = (by_name("Title"), by_name("Status"), by_name("Tags"));
    let fixture = Fixture {
        _dir: dir,
        svc: RustRuntimeService::open(&path, false).unwrap(),
        table_id: table.id,
        table_physical: table.physical_name,
        title_id: title.id,
        status_id: status.id.clone(),
        status_physical: status.physical_name.unwrap(),
        tags_id: tags.id,
    };
    drop(conn);
    fixture
}

fn revision(svc: &RustRuntimeService) -> String {
    svc.connection()
        .query_row("SELECT revision FROM eidos__meta LIMIT 1", [], |row| {
            row.get::<_, i64>(0)
        })
        .unwrap()
        .to_string()
}

fn settings_raw(svc: &RustRuntimeService, field_id: &str) -> String {
    svc.connection()
        .query_row(
            "SELECT settings_json FROM eidos__fields WHERE id = ?1",
            [field_id],
            |row| row.get(0),
        )
        .unwrap()
}

fn options(svc: &RustRuntimeService, field_id: &str) -> Value {
    serde_json::from_str::<Value>(&settings_raw(svc, field_id)).unwrap()["options"].clone()
}

fn row_cells(fx: &Fixture, row_id: &str) -> (Option<String>, String) {
    fx.svc
        .connection()
        .query_row(
            &format!(
                "SELECT \"{}\", \"_updated_at\" FROM \"{}\" WHERE \"_id\" = ?1",
                fx.status_physical, fx.table_physical
            ),
            [row_id],
            |row| Ok((row.get(0)?, row.get(1)?)),
        )
        .unwrap()
}

fn mutate(
    svc: &mut RustRuntimeService,
    table_id: &str,
    changes: Vec<eidos_file_core::rows::RowChange>,
) -> eidos_file_runtime::MutationResult {
    let rev = revision(svc);
    svc.mutate_rows(&RowMutationRequest {
        creation_query: None,
        calendar: None,
        creation_context: None,
        table_id: table_id.to_string(),
        expected_revision: rev,
        returning: None,
        changes,
    })
    .unwrap()
}

fn create(
    svc: &mut RustRuntimeService,
    table_id: &str,
    client_key: &str,
    values: Map<String, Value>,
) -> String {
    let res = mutate(
        svc,
        table_id,
        vec![eidos_file_core::rows::RowChange::Create {
            client_key: client_key.into(),
            values,
            placement: None,
        }],
    );
    res.created[0].row_id.clone()
}

fn values(pairs: Vec<(String, Value)>) -> Map<String, Value> {
    pairs.into_iter().collect()
}

#[test]
fn catalog_only_equal_update_bumps_revision_without_touching_row() {
    let mut fx = setup();
    let row_id = create(
        &mut fx.svc,
        &fx.table_id,
        "seed",
        values(vec![
            (fx.title_id.clone(), json!("Old")),
            (fx.status_id.clone(), json!("Todo")),
        ]),
    );
    // Simulate a legacy/imported row whose stored value names no option.
    fx.svc
        .connection_mut()
        .execute(
            &format!(
                "UPDATE \"{}\" SET \"{}\" = 'Legacy' WHERE \"_id\" = ?1",
                fx.table_physical, fx.status_physical
            ),
            [row_id.as_str()],
        )
        .unwrap();
    let (before_value, before_updated_at) = row_cells(&fx, &row_id);
    assert_eq!(before_value.as_deref(), Some("Legacy"));
    let rev_before = revision(&fx.svc);

    let res = mutate(
        &mut fx.svc,
        &fx.table_id,
        vec![eidos_file_core::rows::RowChange::Update {
            row_id: row_id.clone(),
            values: values(vec![(fx.status_id.clone(), json!("Legacy"))]),
        }],
    );

    assert!(res.changed);
    assert_eq!(
        res.revision,
        (rev_before.parse::<i64>().unwrap() + 1).to_string()
    );
    assert!(res.affected_rows.is_empty());
    assert_eq!(
        options(&fx.svc, &fx.status_id),
        json!([
            {"name": "Todo", "color": "blue"},
            {"name": "Legacy", "color": "gray"},
        ])
    );
    let (after_value, after_updated_at) = row_cells(&fx, &row_id);
    assert_eq!(after_value, before_value);
    assert_eq!(after_updated_at, before_updated_at);
}

#[test]
fn csv_import_neither_creates_options_nor_applies_defaults() {
    let mut fx = setup();
    let rev = revision(&fx.svc);
    let res = fx
        .svc
        .import_csv(&CsvImportRequest {
            table_id: fx.table_id.clone(),
            expected_revision: rev,
            has_header: true,
            columns: vec![CsvImportColumn {
                csv_index: 0,
                field_id: fx.title_id.clone(),
            }],
            csv_utf8: "Title\nFromCsv\n".into(),
        })
        .unwrap();
    assert!(res.changed);
    assert_eq!(res.created_rows.len(), 1);
    let row_id = res.created_rows[0].row_id.clone();
    assert_eq!(
        options(&fx.svc, &fx.status_id),
        json!([{"name": "Todo", "color": "blue"}])
    );
    assert_eq!(
        options(&fx.svc, &fx.tags_id),
        json!([{"name": "Fresh", "color": "green"}])
    );
    // The omitted Select stays empty: CSV import does not apply the
    // ordinary-create `defaultOption`.
    assert_eq!(row_cells(&fx, &row_id).0, None);
}

#[test]
fn valid_default_applies_but_dangling_default_and_inference_create_nothing() {
    let mut fx = setup();
    // Valid configured default: an ordinary create omitting Status gets
    // "Todo", and the catalog is left alone.
    let defaulted = create(
        &mut fx.svc,
        &fx.table_id,
        "defaulted",
        values(vec![(fx.title_id.clone(), json!("Defaulted"))]),
    );
    assert_eq!(row_cells(&fx, &defaulted).0.as_deref(), Some("Todo"));
    assert_eq!(
        options(&fx.svc, &fx.status_id),
        json!([{"name": "Todo", "color": "blue"}])
    );

    // Dangling defaultOption: treated as absent (File 1.0), never
    // resurrected as a value or a catalog entry.
    fx.svc
        .connection_mut()
        .execute(
            "UPDATE eidos__fields SET settings_json = ?1 WHERE id = ?2",
            rusqlite::params![
                r#"{"defaultOption":"Ghost","options":[{"color":"blue","name":"Todo"}]}"#,
                fx.status_id
            ],
        )
        .unwrap();
    let dangling = create(
        &mut fx.svc,
        &fx.table_id,
        "dangling",
        values(vec![(fx.title_id.clone(), json!("Dangling"))]),
    );
    assert_eq!(row_cells(&fx, &dangling).0, None);
    assert_eq!(
        options(&fx.svc, &fx.status_id),
        json!([{"name": "Todo", "color": "blue"}])
    );

    // Creation-query inference: an uncatalogued filter value is not
    // invented into the row, and no option is created for it (or for the
    // dangling default the inference path consults).
    let rev = revision(&fx.svc);
    let res = fx
        .svc
        .mutate_rows(&RowMutationRequest {
            creation_query: Some(RowQuery {
                filter: Some(FilterNode::Eq {
                    field_id: fx.status_id.clone(),
                    value: json!("Inferred"),
                }),
                ..Default::default()
            }),
            calendar: None,
            creation_context: None,
            table_id: fx.table_id.clone(),
            expected_revision: rev,
            returning: None,
            changes: vec![eidos_file_core::rows::RowChange::Create {
                client_key: "inferred".into(),
                values: values(vec![(fx.title_id.clone(), json!("InferredRow"))]),
                placement: None,
            }],
        })
        .unwrap();
    let inferred_row = res.created[0].row_id.clone();
    assert_eq!(row_cells(&fx, &inferred_row).0, None);
    assert_eq!(
        options(&fx.svc, &fx.status_id),
        json!([{"name": "Todo", "color": "blue"}])
    );
}

#[test]
fn corrupt_non_object_settings_rejected_and_preserved() {
    let mut fx = setup();
    let row_id = create(
        &mut fx.svc,
        &fx.table_id,
        "seed",
        values(vec![
            (fx.title_id.clone(), json!("Old")),
            (fx.status_id.clone(), json!("Todo")),
        ]),
    );
    fx.svc
        .connection_mut()
        .execute(
            &format!(
                "UPDATE \"{}\" SET \"{}\" = 'Legacy' WHERE \"_id\" = ?1",
                fx.table_physical, fx.status_physical
            ),
            [row_id.as_str()],
        )
        .unwrap();
    // The schema CHECK rejects non-object settings_json; bypass it to
    // stand in for a legacy/corrupt file.
    fx.svc
        .connection_mut()
        .execute_batch(
            "PRAGMA ignore_check_constraints = ON;\
             UPDATE eidos__fields SET settings_json = '123' WHERE name = 'Status';\
             PRAGMA ignore_check_constraints = OFF;",
        )
        .unwrap();
    let rev_before = revision(&fx.svc);

    let err = fx
        .svc
        .mutate_rows(&RowMutationRequest {
            creation_query: None,
            calendar: None,
            creation_context: None,
            table_id: fx.table_id.clone(),
            expected_revision: rev_before.clone(),
            returning: None,
            changes: vec![eidos_file_core::rows::RowChange::Update {
                row_id: row_id.clone(),
                values: values(vec![(fx.status_id.clone(), json!("NewValue"))]),
            }],
        })
        .unwrap_err();

    assert_eq!(err.code, "invalid-schema", "message: {}", err.message);
    assert_eq!(settings_raw(&fx.svc, &fx.status_id), "123");
    assert_eq!(revision(&fx.svc), rev_before);
    assert_eq!(row_cells(&fx, &row_id).0.as_deref(), Some("Legacy"));
}
