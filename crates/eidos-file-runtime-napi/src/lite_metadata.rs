//! N-API surface for `eidos_file_runtime::lite_metadata`.
//!
//! Declared from the crate root by the natbridge integration
//! (`pub mod lite_metadata;`). Function names become camelCase JS exports:
//! `inspectExplorerSummary`, `createFsMetaEidosFile`,
//! `ensureFsMetaDirectoryField`. Request/response documents cross as JSON
//! strings, matching the existing `NativeEidosRuntime.call` convention, and
//! errors reuse the `__EIDOS_RT_ERR__:` marker the TS adapter decodes.

use std::path::Path;

use eidos_file_runtime::RuntimeErrorPayload;
use eidos_file_runtime::lite_metadata::{
    CreateFsMetaRequest, create_fs_meta_eidos_file as create_fs_meta_eidos_file_runtime,
    ensure_fs_meta_directory_field as ensure_fs_meta_directory_field_runtime,
    inspect_explorer_summary as inspect_explorer_summary_runtime,
};
use napi::bindgen_prelude::*;
use napi_derive::napi;

fn to_napi_err(err: RuntimeErrorPayload) -> Error {
    let encoded = serde_json::to_string(&err).unwrap_or_else(|_| err.message.clone());
    Error::new(
        Status::GenericFailure,
        format!("__EIDOS_RT_ERR__:{encoded}"),
    )
}

#[napi]
pub fn inspect_explorer_summary(
    file_path: String,
    fs_meta_extension: Option<String>,
) -> Result<String> {
    let summary = inspect_explorer_summary_runtime(
        Path::new(&file_path),
        fs_meta_extension.as_deref().map(Path::new),
    )
    .map_err(to_napi_err)?;
    serde_json::to_string(&summary)
        .map_err(|err| to_napi_err(RuntimeErrorPayload::new("internal", err.to_string())))
}

#[napi]
pub fn create_fs_meta_eidos_file(
    file_path: String,
    extension_path: String,
    request_json: String,
) -> Result<()> {
    let request: CreateFsMetaRequest = serde_json::from_str(&request_json).map_err(|err| {
        to_napi_err(RuntimeErrorPayload::new(
            "invalid-request",
            format!("Invalid fs_meta creation request: {err}"),
        ))
    })?;
    create_fs_meta_eidos_file_runtime(Path::new(&file_path), Path::new(&extension_path), &request)
        .map_err(to_napi_err)
}

#[napi]
pub fn ensure_fs_meta_directory_field(
    file_path: String,
    fs_meta_extension: Option<String>,
) -> Result<()> {
    ensure_fs_meta_directory_field_runtime(
        Path::new(&file_path),
        fs_meta_extension.as_deref().map(Path::new),
    )
    .map_err(to_napi_err)
}
