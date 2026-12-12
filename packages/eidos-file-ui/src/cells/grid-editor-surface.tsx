import * as React from "react"
import type {
  CustomCell,
  ProvideEditorComponent,
} from "@glideapps/glide-data-grid"

import { cn } from "../lib/cn"
import { Popover, PopoverContent, PopoverTrigger } from "../ui/primitives"

const ValueEditorHost = React.createContext<{
  anchor: React.ReactElement
  readOnly?: boolean
  onPointerDownOutside?: () => void
  onEscapeKeyDown?: () => void
  onTab?: (commit: () => void, reverse: boolean) => void
  onCloseAutoFocus: NonNullable<
    React.ComponentProps<typeof PopoverContent>["onCloseAutoFocus"]
  >
} | null>(null)

export const EidosFileValueEditorHost = ValueEditorHost.Provider

export function useEidosFileValueEditorReadOnly(): boolean {
  return React.useContext(ValueEditorHost)?.readOnly ?? false
}

/** Record field navigation can finish local type state; Grid retains its own keys. */
export function useEidosFileValueEditorTab(commit: () => void) {
  const host = React.useContext(ValueEditorHost)
  return (event: React.KeyboardEvent): boolean => {
    if (event.key !== "Tab" || event.nativeEvent.isComposing || !host?.onTab)
      return false
    event.preventDefault()
    event.stopPropagation()
    host.onTab(commit, event.shiftKey)
    return true
  }
}

/** Grid supplies its cell anchor; a record supplies its existing field control. */
export function EidosFileValueEditorTrigger() {
  const host = React.useContext(ValueEditorHost)
  return host ? (
    <PopoverTrigger asChild>{host.anchor}</PopoverTrigger>
  ) : (
    <PopoverTrigger>
      <div />
    </PopoverTrigger>
  )
}

export const EIDOS_FILE_GRID_EDITOR_PORTAL_CLASS_NAME =
  "click-outside-ignore z-[10000] w-auto border-0 bg-transparent p-0 shadow-none"

export const EIDOS_FILE_GRID_EDITOR_COLLISION_PADDING = 12

export const EIDOS_FILE_GRID_EDITOR_ALIGN_OFFSET = 0

export const EIDOS_FILE_GRID_EDITOR_SIDE_OFFSET = 0

export const EIDOS_FILE_GRID_EDITOR_CELL_EDGE_COMPENSATION = 1

export const EIDOS_FILE_GRID_EDITOR_FOOTER_CLASS_NAME =
  "flex h-8 shrink-0 items-center border-t border-border/70 px-2.5 text-xs text-muted-foreground"

export const EIDOS_FILE_GRID_EDITOR_CONTROL_CLASS_NAME = "shrink-0 border-b p-2"

export const EIDOS_FILE_GRID_EDITOR_BODY_CLASS_NAME =
  "min-h-0 flex-1 overflow-y-auto p-1.5"

export const GridSurfaceVisibility = React.createContext<
  ((visible: boolean) => void) | null
>(null)

export function EidosFileGridEditorSurface({
  className,
  ...props
}: React.ComponentProps<"div">) {
  const notify = React.useContext(GridSurfaceVisibility)
  React.useLayoutEffect(() => {
    notify?.(true)
    return () => notify?.(false)
  }, [notify])
  return (
    <div
      data-eidos-file-grid-editor-surface=""
      className={cn(
        "click-outside-ignore flex w-80 max-w-[calc(100vw-1rem)] flex-col overflow-hidden rounded-md border border-border/70 bg-popover text-popover-foreground [box-shadow:var(--floating-surface-shadow)]",
        className
      )}
      {...props}
    />
  )
}

export function EidosFileGridEditorHeader({
  icon,
  title,
}: {
  icon: React.ReactNode
  title: React.ReactNode
}) {
  return (
    <div
      data-eidos-file-grid-editor-header=""
      className="flex h-9 shrink-0 items-center gap-2 border-b border-border/60 px-2.5"
    >
      <span className="flex size-4 shrink-0 items-center justify-center text-muted-foreground [&_svg]:size-4">
        {icon}
      </span>
      <span className="eidos-editor-label min-w-0 flex-1 truncate font-medium">
        {title}
      </span>
    </div>
  )
}

export type EidosFileGridEditorPopoverContentProps =
  React.ComponentPropsWithoutRef<typeof PopoverContent>

export const EidosFileGridEditorPopoverContent: React.ForwardRefExoticComponent<
  EidosFileGridEditorPopoverContentProps & React.RefAttributes<HTMLDivElement>
> = React.forwardRef<HTMLDivElement, EidosFileGridEditorPopoverContentProps>(
  (
    {
      align = "start",
      alignOffset = EIDOS_FILE_GRID_EDITOR_ALIGN_OFFSET,
      className,
      collisionPadding = EIDOS_FILE_GRID_EDITOR_COLLISION_PADDING,
      sideOffset = EIDOS_FILE_GRID_EDITOR_SIDE_OFFSET,
      ...props
    },
    ref
  ) => {
    const host = React.useContext(ValueEditorHost)
    return (
      <PopoverContent
        ref={ref}
        align={align}
        alignOffset={alignOffset}
        className={cn(EIDOS_FILE_GRID_EDITOR_PORTAL_CLASS_NAME, className)}
        collisionPadding={collisionPadding}
        data-eidos-file-grid-editor-popover=""
        sideOffset={sideOffset}
        {...props}
        onCloseAutoFocus={host?.onCloseAutoFocus ?? props.onCloseAutoFocus}
        onPointerDownOutside={(event) => {
          host?.onPointerDownOutside?.()
          props.onPointerDownOutside?.(event)
        }}
        onEscapeKeyDown={(event) => {
          host?.onEscapeKeyDown?.()
          props.onEscapeKeyDown?.(event)
        }}
      />
    )
  }
)
EidosFileGridEditorPopoverContent.displayName =
  "EidosFileGridEditorPopoverContent"

/** Record properties already wrap plain editors in a portal. In Grid, escape
 * Glide's clipping rectangle without taking over its commit or focus logic. */
export function GridEditorPortal({ children }: { children: React.ReactNode }) {
  const host = React.useContext(ValueEditorHost)
  const content = React.useRef<HTMLDivElement>(null)
  if (host) return <>{children}</>
  return (
    <Popover open>
      <EidosFileValueEditorTrigger />
      <EidosFileGridEditorPopoverContent
        ref={content}
        role="presentation"
        tabIndex={-1}
        onOpenAutoFocus={(event) => {
          event.preventDefault()
          content.current?.focus({ preventScroll: true })
        }}
        onCloseAutoFocus={(event) => event.preventDefault()}
      >
        {children}
      </EidosFileGridEditorPopoverContent>
    </Popover>
  )
}

export function eidosFileGridPopupEditor<T extends CustomCell>(
  editor: ProvideEditorComponent<T>
) {
  return {
    editor,
    disablePadding: true,
    disableStyling: true,
    styleOverride: {
      marginLeft: EIDOS_FILE_GRID_EDITOR_CELL_EDGE_COMPENSATION,
      marginTop: EIDOS_FILE_GRID_EDITOR_CELL_EDGE_COMPENSATION,
    },
  } as const
}
