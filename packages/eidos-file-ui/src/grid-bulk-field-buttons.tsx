import { useLayoutEffect, useRef, useState } from "react"
import type { EidosFileFieldInfo } from "@eidos.space/eidos-file"
import { Ellipsis } from "lucide-react"
import { useEidosFileUI } from "./context"
import { eidosFileFieldTypeIcon } from "./eidos-file-field-type-picker"
import { Button } from "./ui/primitives"
import {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuItem,
} from "./ui/dropdown-menu"

export function GridBulkFieldButtons({
  fields,
  disabled,
  onEdit,
}: {
  fields: EidosFileFieldInfo[]
  disabled: boolean
  onEdit(field: EidosFileFieldInfo, anchor: DOMRect): void
}) {
  const { translate: t, interactionMode } = useEidosFileUI()
  const clip = useRef<HTMLDivElement>(null)
  const row = useRef<HTMLDivElement>(null)
  const more = useRef<HTMLButtonElement>(null)
  const openingEditor = useRef(false)
  const [visible, setVisible] = useState(fields.length)
  useLayoutEffect(() => {
    const measure = () => {
      if (!clip.current || !row.current || !more.current) return
      const edge = clip.current.getBoundingClientRect().right
      const buttons = Array.from(row.current.children)
      const limit =
        row.current.getBoundingClientRect().right <= edge
          ? edge
          : edge - more.current.offsetWidth - 2
      const overflow = buttons.findIndex(
        (button) => button.getBoundingClientRect().right > limit
      )
      setVisible(overflow < 0 ? buttons.length : overflow)
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(clip.current!)
    observer.observe(row.current!)
    return () => observer.disconnect()
  }, [fields])
  return (
    <div ref={clip} className="relative min-w-0 overflow-hidden border-l pl-1">
      <div ref={row} className="flex w-max items-center gap-0.5">
        {fields.map((field, index) => {
          const Icon = eidosFileFieldTypeIcon(field.type, interactionMode)
          return (
            <Button
              key={field.id}
              type="button"
              size="sm"
              variant="ghost"
              title={field.name}
              className={`h-6 shrink-0 gap-1 px-1.5 text-xs ${index >= visible ? "invisible" : ""}`}
              disabled={disabled}
              onClick={(e) =>
                onEdit(field, e.currentTarget.getBoundingClientRect())
              }
            >
              {Icon && (
                <Icon
                  aria-hidden="true"
                  className="size-3.5 text-muted-foreground"
                />
              )}
              <span className="max-w-36 truncate">{field.name}</span>
            </Button>
          )
        })}
      </div>
      <DropdownMenu modal={false}>
        <DropdownMenuTrigger asChild>
          <Button
            ref={more}
            type="button"
            variant="ghost"
            size="icon"
            disabled={disabled}
            aria-label={t("More fields")}
            title={t("More fields")}
            className={`absolute inset-y-0 right-0 size-6 ${visible >= fields.length ? "invisible" : ""}`}
          >
            <Ellipsis className="size-4" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent
          align="end"
          aria-label={t("More fields")}
          className="max-h-[min(20rem,var(--radix-dropdown-menu-content-available-height))] overflow-y-auto"
          onCloseAutoFocus={(event) => {
            if (openingEditor.current) event.preventDefault()
            openingEditor.current = false
          }}
        >
          {fields.slice(visible).map((field) => {
            const Icon = eidosFileFieldTypeIcon(field.type, interactionMode)
            return (
              <DropdownMenuItem
                key={field.id}
                disabled={disabled}
                onSelect={() => {
                  if (!more.current) return
                  openingEditor.current = true
                  onEdit(field, more.current.getBoundingClientRect())
                }}
              >
                {Icon && <Icon aria-hidden="true" className="size-3.5" />}
                {field.name}
              </DropdownMenuItem>
            )
          })}
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  )
}
