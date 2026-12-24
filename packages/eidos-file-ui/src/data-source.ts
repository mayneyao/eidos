import type {
  EidosFileDataSource,
  EidosFileSnapshot,
  EidosFileRowQuery,
} from "@eidos.space/eidos-file"

/** Editor-level additions built from normative Runtime mutations. */
export interface EidosFileEditorDataSource extends EidosFileDataSource {
  /** Commit a chunk of pasted records in one Runtime mutation. Returns the last affected record and the table count. */
  pasteRows?(
    tableId: string,
    rows: {
      rowId?: string
      fields: Parameters<EidosFileDataSource["insertRow"]>[1]
    }[],
    creationContext?: Parameters<EidosFileDataSource["insertRow"]>[2],
    query?: Parameters<EidosFileDataSource["insertRow"]>[3]
  ): ReturnType<EidosFileDataSource["insertRow"]>
  reorderTables?(tableIds: string[]): Promise<EidosFileSnapshot>
  /** Count an unsaved filter without changing saved views or paging cursors. */
  previewRowCount?(tableId: string, query: EidosFileRowQuery): Promise<number>
  /** Whether any row in the full Table has SQL NULL for this Field. */
  hasNullValues?(tableId: string, fieldId: string): Promise<boolean>
}

export type { EidosFileDataSource } from "@eidos.space/eidos-file"
