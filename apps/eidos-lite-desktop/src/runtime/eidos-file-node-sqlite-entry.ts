/**
 * Lite-only pure entry for `@eidos.space/eidos-file/node-sqlite`.
 *
 * Re-exports only the connection-port and schema-merge helpers Lite
 * production uses. The `openEidosFile`/`createEidosFile` wrappers (which
 * instantiate the JavaScript `EidosFileRuntime`) are deliberately absent:
 * importing them in production code must fail the bundle, not silently fall
 * back. Test/benchmark fixture code keeps using the real subpath via the
 * Vitest alias.
 */
export {
  NodeSqliteConnectionPort,
  NodeSqliteEidosFileConnection,
  hasSqliteHeader,
  mergeEidosSystemMetadataFiles,
  planEidosSchemaMergeFiles,
} from "../../../../packages/eidos-file/src/node-sqlite"
