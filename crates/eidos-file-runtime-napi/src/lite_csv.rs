//! N-API surface behind `beginLiteCsvImport` in Lite's `lite-csv-native.ts`.
//!
//! One native handle owns one in-flight `LiteCsvImport` transaction:
//! `beginLiteCsvImport(path, planJson)` creates the table inside the
//! transaction and exposes it as `table` (JSON), `append(rowsJson)` streams
//! converted row batches through it, `commit()` returns the table JSON, and
//! `rollback()` abandons it. Dropping the handle rolls back.

use std::path::Path;

use eidos_file_runtime::lite_csv::{LiteCsvImport, LiteCsvImportPlan};
use napi::bindgen_prelude::*;
use napi_derive::napi;
use serde_json::{Map, Value as JsonValue};

use crate::to_napi_err;

#[napi]
pub struct NativeLiteCsvImport {
    inner: Option<LiteCsvImport>,
    table_json: String,
}

fn table_json(import: &LiteCsvImport) -> Result<String> {
    serde_json::to_string(import.table())
        .map_err(|e| Error::new(Status::GenericFailure, e.to_string()))
}

#[napi]
impl NativeLiteCsvImport {
    #[napi(getter)]
    pub fn table(&self) -> String {
        self.table_json.clone()
    }

    #[napi]
    pub fn append(&mut self, rows_json: String) -> Result<()> {
        let import = self
            .inner
            .as_mut()
            .ok_or_else(|| Error::new(Status::GenericFailure, "Lite CSV import is closed"))?;
        let rows: Vec<Map<String, JsonValue>> = serde_json::from_str(&rows_json).map_err(|e| {
            Error::new(
                Status::GenericFailure,
                format!("Invalid Lite CSV rows: {e}"),
            )
        })?;
        import.append(&rows).map_err(to_napi_err)?;
        Ok(())
    }

    #[napi]
    pub fn commit(&mut self) -> Result<String> {
        let mut import = self
            .inner
            .take()
            .ok_or_else(|| Error::new(Status::GenericFailure, "Lite CSV import is closed"))?;
        let table = import.commit().map_err(to_napi_err)?;
        serde_json::to_string(&table).map_err(|e| Error::new(Status::GenericFailure, e.to_string()))
    }

    #[napi]
    pub fn rollback(&mut self) {
        if let Some(mut import) = self.inner.take() {
            import.rollback();
        }
    }
}

impl Drop for NativeLiteCsvImport {
    fn drop(&mut self) {
        if let Some(mut import) = self.inner.take() {
            import.rollback();
        }
    }
}

#[napi]
pub fn begin_lite_csv_import(
    target_path: String,
    plan_json: String,
) -> Result<NativeLiteCsvImport> {
    let plan: LiteCsvImportPlan = serde_json::from_str(&plan_json).map_err(|e| {
        Error::new(
            Status::GenericFailure,
            format!("Invalid Lite CSV import plan: {e}"),
        )
    })?;
    let import = LiteCsvImport::begin(Path::new(&target_path), &plan).map_err(to_napi_err)?;
    let table_json = table_json(&import)?;
    Ok(NativeLiteCsvImport {
        inner: Some(import),
        table_json,
    })
}
