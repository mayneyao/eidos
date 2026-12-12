import {
  createContext,
  useContext,
  useEffect,
  useState,
  type ReactNode,
} from "react"
import { Zap } from "lucide-react"
import type { EidosFileRowRange } from "@eidos.space/eidos-file"

export interface EidosFileActionTarget {
  /** Null with rowId targets that record; null alone targets the whole view. */
  ranges: readonly EidosFileRowRange[] | null
  rowId?: string
  /** Single attachment targeted by a file-cell action, relative to this File. */
  fileUri?: string
}
export interface EidosFileTableAction {
  id: string
  title: string
  icon?: ReactNode
  /** Host-confirmed equivalent action for the same attachment. */
  replaces?: "core/open-file"
}
export interface EidosFileTableActions {
  list(target: EidosFileActionTarget): Promise<EidosFileTableAction[]>
  run(id: string, target: EidosFileActionTarget): void
}
export const EidosFileTableActionsContext =
  createContext<EidosFileTableActions | null>(null)
export function useEidosFileTableActions(
  target: EidosFileActionTarget,
  enabled = true
) {
  const actions = useContext(EidosFileTableActionsContext)
  const key = JSON.stringify(target)
  const [listing, setListing] = useState<{
    owner: EidosFileTableActions
    key: string
    items: EidosFileTableAction[]
    error: string
  } | null>(null)
  useEffect(() => {
    if (!actions || !enabled) return
    let live = true
    void actions.list(JSON.parse(key) as EidosFileActionTarget).then(
      (next) => {
        if (live) {
          setListing({ owner: actions, key, items: next, error: "" })
        }
      },
      (cause) => {
        if (live)
          setListing({ owner: actions, key, items: [], error: String(cause) })
      }
    )
    return () => {
      live = false
    }
  }, [actions, key, enabled])
  const current =
    enabled && listing?.owner === actions && listing.key === key
      ? listing
      : null
  return { actions, items: current?.items ?? [], error: current?.error ?? "" }
}

export function EidosFileTableActionMenu({
  target,
  onClose,
}: {
  target: EidosFileActionTarget
  onClose(): void
}) {
  const { actions, items, error } = useEidosFileTableActions(target)
  return (
    <>
      {items.length > 0 && (
        <div role="separator" className="my-1 h-px bg-border" />
      )}
      {items.map((item) => (
        <button
          key={item.id}
          role="menuitem"
          className="flex h-7 w-full items-center gap-2 rounded-[3px] px-2 text-left text-xs text-popover-foreground outline-hidden hover:bg-editor-hover hover:text-foreground focus-visible:bg-editor-hover"
          onClick={() => {
            onClose()
            actions?.run(item.id, target)
          }}
        >
          <span
            aria-hidden="true"
            className="flex h-3.5 w-3.5 shrink-0 items-center justify-center"
          >
            {item.icon ?? <Zap className="h-3.5 w-3.5" />}
          </span>
          {item.title}
        </button>
      ))}
      {error && (
        <p role="alert" className="px-2 text-xs text-destructive">
          {error}
        </p>
      )}
    </>
  )
}
