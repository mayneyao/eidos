import { loadAddon } from "./rust-runtime-adapter"

/**
 * Native Rust Lite metadata surface (`crates/eidos-file-runtime-napi`):
 * explorer summary inspection and `fs_meta` catalog creation/upgrade.
 * Method names mirror the N-API exports declared in
 * `crates/eidos-file-runtime-napi/src/lite_metadata.rs`.
 */
export interface LiteMetadataNativeModule {
  inspectExplorerSummary(
    filePath: string,
    fsMetaExtension: string | null
  ): string
  createFsMetaEidosFile(
    filePath: string,
    extensionPath: string,
    requestJson: string
  ): void
  ensureFsMetaDirectoryField(
    filePath: string,
    fsMetaExtension: string | null
  ): void
}

const RUST_ERROR_MARKER = "__EIDOS_RT_ERR__:"

/** Decodes the Rust `RuntimeErrorPayload` marker, preserving `code`/fields. */
export function decodeLiteMetadataNativeError(error: unknown): Error {
  const message =
    error instanceof Error
      ? error.message
      : typeof error === "string"
        ? error
        : String(error)
  const index = message.indexOf(RUST_ERROR_MARKER)
  if (index !== -1) {
    try {
      const payload = JSON.parse(
        message.slice(index + RUST_ERROR_MARKER.length)
      ) as Record<string, unknown>
      const out = new Error(
        typeof payload.message === "string"
          ? payload.message
          : "Rust Lite metadata error"
      )
      Object.assign(out, payload)
      return out
    } catch {
      // fall through to the raw message
    }
  }
  return error instanceof Error ? error : new Error(message)
}

export function loadLiteMetadataNative(): LiteMetadataNativeModule {
  try {
    return loadAddon()
  } catch (error) {
    throw decodeLiteMetadataNativeError(error)
  }
}

export function inspectExplorerSummaryNative(
  filePath: string,
  fsMetaExtension: string | null
): string {
  try {
    return loadLiteMetadataNative().inspectExplorerSummary(
      filePath,
      fsMetaExtension
    )
  } catch (error) {
    throw decodeLiteMetadataNativeError(error)
  }
}

export function createFsMetaEidosFileNative(
  filePath: string,
  extensionPath: string,
  requestJson: string
): void {
  try {
    loadLiteMetadataNative().createFsMetaEidosFile(
      filePath,
      extensionPath,
      requestJson
    )
  } catch (error) {
    throw decodeLiteMetadataNativeError(error)
  }
}

export function ensureFsMetaDirectoryFieldNative(
  filePath: string,
  fsMetaExtension: string | null
): void {
  try {
    loadLiteMetadataNative().ensureFsMetaDirectoryField(
      filePath,
      fsMetaExtension
    )
  } catch (error) {
    throw decodeLiteMetadataNativeError(error)
  }
}
