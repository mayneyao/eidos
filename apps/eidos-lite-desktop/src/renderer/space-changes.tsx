import type { ReactNode } from "react"

export function SpaceChanges({
  visible,
  view,
  sync,
  children,
}: {
  visible: boolean
  view: string
  sync: ReactNode
  children: ReactNode
}) {
  const remote = view === "sync" || view === "clone"
  return (
    <div
      className="workspace-space-pane space-changes"
      hidden={!visible}
      data-view={remote ? "sync" : view}
    >
      {children}
      {sync && (
        <div className="workspace-space-pane" hidden={!remote}>
          {sync}
        </div>
      )}
    </div>
  )
}
