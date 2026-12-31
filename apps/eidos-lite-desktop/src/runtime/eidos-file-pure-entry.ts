/**
 * Lite-only pure entry for `@eidos.space/eidos-file`.
 *
 * Vite aliases the package barrel to this module for every Lite production
 * bundle (Electron main, preload, renderer), so the JavaScript
 * `EidosFileRuntime` core (`runtime.ts`), the `Runtime.create`/`Runtime.open`
 * service (`runtime-service.ts`), and the WASM/browser/better-sqlite3 entries
 * are never reachable from a production import. Only names Lite, the shared
 * UI, and Pite production code actually import are re-exported, each from the
 * pure module that defines it; no behavior is reimplemented here.
 *
 * Two value exports still live in `runtime-service.ts` upstream
 * (`EIDOS_RUNTIME_LIMITS`, `isEidosFileFieldWritable`). They are re-exported
 * explicitly below so tree shaking keeps only those two definitions; move
 * them to a pure module upstream and delete these two lines.
 * `eidos-file-pure-entry.test.ts` guards this list against production imports.
 */
export {
  ConnectionPortEidosFileConnection,
  assertInt64Decimal,
} from "../../../../packages/eidos-file/src/connection-port"
export {
  canonicalizeEidosFileJson,
  parseEidosFileJson,
} from "../../../../packages/eidos-file/src/canonical-json"
export {
  eidosFileConversionTargetNullable,
  eidosFileTextMultiSelectChoices,
  isEidosFileUriReference,
  planCanonicalFieldConversion,
  recommendedEidosFileConversionPolicies,
} from "../../../../packages/eidos-file/src/canonical-conversion"
export {
  eidosFileColumnStatLabel,
  eidosFileColumnStatTypesForField,
} from "../../../../packages/eidos-file/src/column-stats"
export {
  EIDOS_FILE_CSV_INFERENCE_ROW_COUNT,
  EIDOS_FILE_CSV_PREVIEW_ROW_COUNT,
  createEidosFileCsvImportPlan,
  eidosFileCsvRowToEidosFileRow,
  encodeEidosFileCsvRecord,
  inferEidosFileColumnType,
  planEidosFileCsvImport,
  prepareEidosFileCsvImport,
} from "../../../../packages/eidos-file/src/csv"
export {
  MUTABLE_BASE_FIELD_TYPES,
  decodeEidosFileMultiSelectValues,
  eidosFileFieldConversionMayRequireLossyConfirmation,
  encodeEidosFileMultiSelectValues,
  isMutableEidosFileFieldType,
} from "../../../../packages/eidos-file/src/field-conversion"
export {
  eidosFileFieldQueryCapabilities,
  eidosFileTypeRefQueryCapabilities,
} from "../../../../packages/eidos-file/src/field-query-capabilities"
export {
  assertEidosFileValues,
  decodeEidosFileValues,
  eidosFileUriClass,
  encodeEidosFileValues,
} from "../../../../packages/eidos-file/src/file-values"
export {
  EIDOS_FILE_FORMULA_FUNCTION_NAMES,
  compileEidosFileFormula,
  compileEidosFileFormulaFields,
} from "../../../../packages/eidos-file/src/formula"
export {
  EIDOS_FILE_FORM_INPUT_FIELD_TYPES,
  eidosFileFormViewFields,
  eidosFileFormViewProperties,
  isEidosFileFormInputField,
} from "../../../../packages/eidos-file/src/form-view"
export {
  isEidosFileUuid,
  quoteIdentifier,
} from "../../../../packages/eidos-file/src/identifiers"
export {
  decodeEidosFileJsonArray,
  decodeEidosFileStringArray,
} from "../../../../packages/eidos-file/src/json-array-values"
export {
  eidosFileLookupAggregateSupportsTarget,
  eidosFileLookupDisplayType,
} from "../../../../packages/eidos-file/src/lookup"
export { normalizeEidosFileFilter } from "../../../../packages/eidos-file/src/query"
export {
  mergeEidosFilePluginConfig,
  readEidosFilePluginConfig,
} from "../../../../packages/eidos-file/src/plugin-config"
export {
  decodeEidosFileRelationDisplay,
  decodeEidosFileRelationIds,
  encodeEidosFileRelationIds,
} from "../../../../packages/eidos-file/src/relation-values"
export {
  parseEidosFileSelectDefaultOption,
  parseEidosFileSelectOptions,
} from "../../../../packages/eidos-file/src/select-options"
export {
  EIDOS_SYSTEM_METADATA_TABLES,
  normalizeEidosSchemaMergeWithRename,
} from "../../../../packages/eidos-file/src/system-metadata-merge"
export {
  isCanonicalEidosFileDate,
  isCanonicalEidosFileInstant,
} from "../../../../packages/eidos-file/src/temporal"
export { eidosFileTemporalDefaultValue } from "../../../../packages/eidos-file/src/temporal-defaults"
export { validateEidosFile } from "../../../../packages/eidos-file/src/validation"
export {
  EIDOS_FILE_CALENDAR_MAX_YEAR,
  EIDOS_FILE_CALENDAR_MIN_YEAR,
  EIDOS_FILE_CALENDAR_TIME_ZONE_DATA,
  assertEidosFileCalendarZone,
  eidosFileCalendarDateRangeIntervals,
  projectEidosFileCalendarInstant,
  resolveEidosFileCalendarInstant,
  supportsEidosFileCalendarProfile,
} from "../../../../packages/eidos-file/src/calendar-day"
export {
  assertEidosFileCalendarContext,
  eidosFileCalendarPeriodBounds,
  hasEidosFileCalendarQuery,
  isEidosFileCalendarPeriodValue,
} from "../../../../packages/eidos-file/src/calendar-period"
export {
  EIDOS_FILE_CALENDAR_WINDOW_COUNT_MAX,
  eidosFileCalendarWindowBounds,
  hasEidosFileCalendarWindowQuery,
  isEidosFileCalendarWindowValue,
} from "../../../../packages/eidos-file/src/calendar-window"
export {
  hasRetiredEidosFileDateQuery,
  upgradeEidosFileDateQuery,
} from "../../../../packages/eidos-file/src/calendar-query-upgrade"
// TODO: move these two definitions into a pure upstream module,
// then remove this re-export block.
export {
  EIDOS_RUNTIME_LIMITS,
  isEidosFileFieldWritable,
} from "../../../../packages/eidos-file/src/runtime-service"
export type {
  AssetLease,
  HostCapabilities,
  HostLimits,
  HostSaveResult,
  HostServiceCapabilities,
  HostServices,
  HostSessionState,
  QueryResult,
  SqlValue,
  UrlImageLease,
} from "../../../../packages/eidos-file/src/adapter-contract"
export type {
  EidosFileConnection,
  EidosFileSqlPrimitive,
} from "../../../../packages/eidos-file/src/connection"
export type { EidosFileDataSource } from "../../../../packages/eidos-file/src/data-source"
export type { MutableEidosFileFieldType } from "../../../../packages/eidos-file/src/field-conversion"
export type {
  EidosFileFormInputFieldType,
  EidosFileFormViewFieldProperties,
  EidosFileFormViewProperties,
} from "../../../../packages/eidos-file/src/form-view"
export type {
  EidosFileSession,
  EidosFileSessionState,
} from "../../../../packages/eidos-file/src/host"
export type {
  JsonObject,
  RequestContext,
} from "../../../../packages/eidos-file/src/protocol-types"
export type {
  EidosFileActionRow,
  EidosFilePluginConfig,
} from "../../../../packages/eidos-file/src/plugin-config"
export type {
  AggregateItem,
  AtomicType,
  FieldDescriptor,
  FileEntry,
  FilterNode,
  FilterOperand,
  FormulaDefinition,
  GroupPage,
  GroupRequest,
  LogicalValue,
  LookupDefinition,
  MutationResult,
  NewField,
  ProjectedRow,
  ProjectionSpec,
  QueryRowsRequest,
  RecordNeighbors,
  RelationDefinition,
  RowChange,
  RowPage,
  RowQuery,
  RuntimeCapabilities,
  RuntimeClient,
  RuntimeHostBridge,
  RuntimeLimits,
  RuntimeSnapshot,
  SavedViewQuery,
  SchemaChange,
  SchemaDescriptor,
  SchemaLeafChange,
  SchemaPreflightResult,
  StoredFieldType,
  TableDescriptor,
  TypeRef,
  ViewDescriptor,
} from "../../../../packages/eidos-file/src/runtime-contract"
export type {
  EidosSchemaMergeChoice,
  EidosSchemaMergePlan,
  EidosSystemMergeDomainConflict,
  EidosSystemMergeResult,
} from "../../../../packages/eidos-file/src/system-metadata-merge"
export type { EidosFileCreationContext } from "../../../../packages/eidos-file/src/temporal-defaults"
export type {
  CreateEidosFileFieldInput,
  CreateEidosFileSourceFieldInput,
  CreateEidosFileTableInput,
  CreateEidosFileViewInput,
  EidosFileColumnStatConfig,
  EidosFileColumnStatResult,
  EidosFileColumnStatType,
  EidosFileCsvFieldType,
  EidosFileCsvImportIssue,
  EidosFileCsvImportOptions,
  EidosFileCsvImportPlan,
  EidosFileCsvImportResult,
  EidosFileFieldInfo,
  EidosFileFieldPlacement,
  EidosFileFieldType,
  EidosFileFilterGroup,
  EidosFileFilterOperator,
  EidosFileFilterRule,
  EidosFileFilterRuleValue,
  EidosFileFilterValue,
  EidosFileFormulaPreview,
  EidosFileFormulaPreviewInput,
  EidosFileFormulaResultType,
  EidosFileLogicalValue,
  EidosFileLookupAggregate,
  EidosFileMetadata,
  EidosFileOptionValueChange,
  EidosFileRelationValue,
  EidosFileRow,
  EidosFileRowGroupCount,
  EidosFileRowMutationResult,
  EidosFileRowPage,
  EidosFileRowPageProjection,
  EidosFileRowQuery,
  EidosFileRowRange,
  EidosFileRowValue,
  EidosFileRowViewPlacement,
  EidosFileRowsDeleteResult,
  EidosFileRowsMutationResult,
  EidosFileRowsUndoResult,
  EidosFileSelectOption,
  EidosFileSnapshot,
  EidosFileSort,
  EidosFileSortDirection,
  EidosFileTableAggregateOptions,
  EidosFileTableAggregateResult,
  EidosFileTableInfo,
  EidosFileTableSnapshot,
  EidosFileViewInfo,
  EidosFileViewRowPlacement,
  EidosFileViewRowsReorderResult,
  UpdateEidosFileFieldInput,
  UpdateEidosFileTableInput,
  UpdateEidosFileViewInput,
} from "../../../../packages/eidos-file/src/types"
export type {
  EidosFileCalendarContext,
  EidosFileCalendarPeriodBounds,
  EidosFileCalendarPeriodValue,
} from "../../../../packages/eidos-file/src/calendar-period"
// Type-only: erased at build time, keeps type positions working without
// pulling the JS runtime core into any bundle.
export type { EidosFileRuntime } from "../../../../packages/eidos-file/src/runtime"
