import type {
  EidosFileDataSource,
  EidosFileLogicalValue,
  EidosFileRow,
  EidosFileRowMutationResult,
  EidosFileSnapshot,
} from "@eidos.space/eidos-file"

/** Editor-level additions built from normative Runtime mutations. */
export interface EidosFileEditorDataSource extends EidosFileDataSource {
  updateRows?(
    tableId: string,
    updates: {
      rowId: string
      fields: Record<string, EidosFileLogicalValue>
      expected?: Record<string, EidosFileLogicalValue>
    }[]
  ): Promise<{ before: EidosFileRow[]; results: EidosFileRowMutationResult[] }>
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
  /** Whether any row in the full Table has SQL NULL for this Field. */
  hasNullValues?(tableId: string, fieldId: string): Promise<boolean>
}

export type { EidosFileDataSource } from "@eidos.space/eidos-file"
