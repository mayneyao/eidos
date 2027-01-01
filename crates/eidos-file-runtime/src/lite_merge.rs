//! Trusted schema-rename step for Lite's system-metadata merge
//! normalization (`packages/eidos-file/src/system-metadata-merge.ts`).
//!
//! Each rename runs through the canonical core schema leaf
//! (`rename-field`) inside one immediate transaction together with
//! semantic validation, the foreign-key check and the revision bump at
//! the shared schema `instant` supplied by the merge algorithm. A failing
//! rename rolls back its own transaction; renames already applied in the
//! same call stay applied, matching the former per-field JS loop on the
//! Graft private copies. No merge-result or timestamp fix-ups happen
//! outside the rename transaction.

use eidos_file_core::ddl;
use eidos_file_core::schema_ops::{
    SchemaLeafChange, apply_runtime_schema_leaf, ensure_foreign_keys,
};
use eidos_file_core::validate::{ValidationLevel, validate};
use rusqlite::{Connection, OptionalExtension, TransactionBehavior};

use crate::contract::{RuntimeErrorPayload, RuntimeResult};

/// One field rename on a private merge copy. `table_id` is cross-checked
/// against the stored field row before anything is written.
#[derive(Debug, Clone)]
pub struct LiteMergeRenameOperation {
    pub table_id: String,
    pub field_id: String,
    pub name: String,
}

fn adapter_error(error: rusqlite::Error) -> RuntimeErrorPayload {
    RuntimeErrorPayload::new("adapter-error", error.to_string())
}

/// Applies `operations` in order, one immediate transaction per rename.
/// Renames whose stored name already equals the target are no-ops (no
/// revision bump), mirroring the JS normalization loop.
pub fn rename_lite_merge_fields(
    conn: &mut Connection,
    instant: &str,
    operations: &[LiteMergeRenameOperation],
) -> RuntimeResult<()> {
    for operation in operations {
        let tx = conn
            .transaction_with_behavior(TransactionBehavior::Immediate)
            .map_err(adapter_error)?;
        let context: Option<(String, String)> = tx
            .query_row(
                "SELECT table_id,name FROM eidos__fields WHERE id=?",
                [&operation.field_id],
                |row| Ok((row.get(0)?, row.get(1)?)),
            )
            .optional()
            .map_err(adapter_error)?;
        let Some((field_table_id, current_name)) = context else {
            return Err(RuntimeErrorPayload::new(
                "not-found",
                format!("Field {}", operation.field_id),
            ));
        };
        if field_table_id != operation.table_id {
            return Err(RuntimeErrorPayload::new(
                "invalid-request",
                format!(
                    "Field {} does not belong to table {}",
                    operation.field_id, operation.table_id
                ),
            ));
        }
        if current_name == operation.name {
            continue;
        }
        let (changed, _) = apply_runtime_schema_leaf(
            &tx,
            &SchemaLeafChange::RenameField {
                field_id: operation.field_id.clone(),
                name: operation.name.clone(),
            },
            instant,
        )
        .map_err(RuntimeErrorPayload::from_core)?;
        if changed {
            let report = validate(&tx, ValidationLevel::Semantic, 1000)
                .map_err(RuntimeErrorPayload::from_core)?;
            if !report.valid {
                let message = report
                    .diagnostics
                    .iter()
                    .map(|d| d.message.clone())
                    .collect::<Vec<_>>()
                    .join("; ");
                return Err(RuntimeErrorPayload::new(
                    "invalid-schema",
                    format!("Field rename failed validation: {message}"),
                ));
            }
            ensure_foreign_keys(&tx).map_err(RuntimeErrorPayload::from_core)?;
            ddl::increment_revision(&tx, instant).map_err(RuntimeErrorPayload::from_core)?;
            tx.commit().map_err(adapter_error)?;
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use eidos_file_core::model::{load_fields, load_file_meta};
    use eidos_file_core::schema_ops::{NewField, SchemaLeafChange as Leaf, apply_schema_change};

    const INSTANT: &str = "2026-08-13T00:03:00.000Z";

    fn fixture() -> (tempfile::TempDir, Connection, String, String) {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("merge.eidos");
        ddl::create_eidos_file(&path, Some("Merge")).unwrap();
        let mut conn = Connection::open(&path).unwrap();
        ddl::configure_connection(&conn).unwrap();
        let field = |client_key: &str, name: &str| NewField {
            client_key: client_key.into(),
            name: name.into(),
            kind: eidos_file_core::model::FieldType::Text,
            position: None,
            nullable: Some(true),
            settings: None,
            definition: None,
        };
        let change = Leaf::CreateTable {
            client_key: "t".into(),
            name: "Tasks".into(),
            position: None,
            settings: None,
            fields: vec![field("title", "Title"), field("owner", "Owner")],
            label_field_client_key: Some("title".into()),
        };
        let created = apply_schema_change(&mut conn, &change, Some("0")).unwrap();
        let table_id = created
            .created_objects
            .iter()
            .find(|o| o.object == eidos_file_core::schema_ops::CreatedObjectKind::Table)
            .map(|o| o.id.clone())
            .unwrap();
        let owner_id = load_fields(&conn)
            .unwrap()
            .into_iter()
            .find(|f| f.name == "Owner")
            .unwrap()
            .id;
        (dir, conn, table_id, owner_id)
    }

    fn operation(table_id: &str, field_id: &str, name: &str) -> LiteMergeRenameOperation {
        LiteMergeRenameOperation {
            table_id: table_id.into(),
            field_id: field_id.into(),
            name: name.into(),
        }
    }

    #[test]
    fn rename_applies_leaf_validation_and_revision_at_instant() {
        let (_dir, mut conn, table_id, owner_id) = fixture();
        let before = load_file_meta(&conn).unwrap();
        rename_lite_merge_fields(
            &mut conn,
            INSTANT,
            &[operation(&table_id, &owner_id, "Assignee")],
        )
        .unwrap();
        let field = load_fields(&conn)
            .unwrap()
            .into_iter()
            .find(|f| f.id == owner_id)
            .unwrap();
        assert_eq!(field.name, "Assignee");
        assert_eq!(field.physical_name.as_deref(), Some("Assignee"));
        assert_eq!(field.updated_at, INSTANT);
        let after = load_file_meta(&conn).unwrap();
        assert_eq!(after.revision, before.revision + 1);
        assert_eq!(after.updated_at, INSTANT);
    }

    #[test]
    fn same_name_rename_is_noop_without_revision_bump() {
        let (_dir, mut conn, table_id, owner_id) = fixture();
        let before = load_file_meta(&conn).unwrap();
        rename_lite_merge_fields(
            &mut conn,
            INSTANT,
            &[operation(&table_id, &owner_id, "Owner")],
        )
        .unwrap();
        let after = load_file_meta(&conn).unwrap();
        assert_eq!(after.revision, before.revision);
    }

    #[test]
    fn failed_rename_rolls_back_and_keeps_revision() {
        let (_dir, mut conn, table_id, owner_id) = fixture();
        let before = load_file_meta(&conn).unwrap();
        let err = rename_lite_merge_fields(
            &mut conn,
            INSTANT,
            &[
                operation(&table_id, &owner_id, "Assignee"),
                operation(&table_id, "missing-field", "Nope"),
            ],
        )
        .unwrap_err();
        assert_eq!(err.code, "not-found");
        // First rename committed in its own transaction; the failed rename
        // left no partial writes and no extra revision bump.
        let field = load_fields(&conn)
            .unwrap()
            .into_iter()
            .find(|f| f.id == owner_id)
            .unwrap();
        assert_eq!(field.name, "Assignee");
        assert_eq!(load_file_meta(&conn).unwrap().revision, before.revision + 1);
    }
}
