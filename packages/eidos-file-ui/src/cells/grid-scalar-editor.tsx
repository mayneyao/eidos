import { useLayoutEffect, useMemo, useRef } from "react"
import type {
  EidosFileFieldInfo,
  EidosFileRowValue,
} from "@eidos.space/eidos-file"
import type {
  GridCell,
  ProvideEditorCallback,
  ProvideEditorComponent,
} from "@glideapps/glide-data-grid"
import { eidosFileValueToGridCell } from "../eidos-file-grid-adapter"
import { InlineFieldOverlay } from "../eidos-file-record-property-editor"
import { useEidosFilePendingEdit } from "../use-pending-edit"

// Glide clones a cell when typing starts. Keep the original value independent
// of its display data (formatted numbers, image URLs, and Int64 strings).
export const scalarField = Symbol("scalarField")
export const scalarValue = Symbol("scalarValue")
type ScalarCell = GridCell & {
  [scalarField]?: EidosFileFieldInfo
  [scalarValue]?: EidosFileRowValue
}

export function useGridScalarEditor() {
  const active = useRef(false)
  return useMemo(() => {
    const Editor: ProvideEditorComponent<GridCell> = ({
      value,
      initialValue,
      target,
      isHighlighted,
      validatedSelection,
      onFinishedEditing,
    }) => {
      const cell: ScalarCell = value
      const field = cell[scalarField]
      useEidosFilePendingEdit(true)
      useLayoutEffect(() => {
        active.current = true
        return () => {
          active.current = false
        }
      }, [])
      if (!field) return null
      return (
        <InlineFieldOverlay
          field={field}
          row={{ [field.tableColumnName]: cell[scalarValue] ?? null }}
          disabled={false}
          label={field.name}
          point={target}
          grid={{
            initialDraft: initialValue,
            highlight: isHighlighted,
            selection: validatedSelection,
          }}
          onFinish={(next, movement) => {
            if (next === undefined)
              return onFinishedEditing(undefined, movement)
            const edited = eidosFileValueToGridCell(field, next)
            // Keep the source row tags for overlays opened before a re-sort.
            onFinishedEditing(Object.assign({}, value, edited), movement)
          }}
        />
      )
    }
    const provider = {
      editor: Editor,
      disablePadding: true,
      disableStyling: true,
    }
    const provide: ProvideEditorCallback<GridCell> = (cell: ScalarCell) =>
      cell[scalarField] ? provider : undefined
    // Radix owns outside clicks while our overlay is mounted. Letting Glide
    // also finish would discard the draft or save its initial keystroke.
    return { provide, isOutsideClick: () => !active.current }
  }, [])
}
