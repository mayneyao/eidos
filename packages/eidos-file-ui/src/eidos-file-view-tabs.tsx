import {
  useMemo,
  useRef,
  useState,
  type ComponentProps,
  type ReactNode,
} from "react"
import type { EidosFileViewInfo } from "@eidos.space/eidos-file"

import { EidosFileViewTabStrip } from "./eidos-file-editor-chrome"
import type { EidosFilePlugin } from "./plugin"
import { useEidosFileUI } from "./context"
import {
  EidosFileViewSelector,
  eidosFilePluginContributionId,
  type EidosFilePluginViewContribution,
  type EidosFileViewSelectorRequest,
} from "./eidos-file-view-selector"
export interface EidosFileViewTabActions {
  canDelete: boolean
  configure: () => void
  delete: () => void
  deleteDisabledReason?: string
  disabled: boolean
  exportCsv?: () => void
  exportingCsv: boolean
  rename: () => void
}

export type EidosFileViewTabRenderer = (
  view: EidosFileViewInfo,
  tab: ReactNode,
  actions: EidosFileViewTabActions
) => ReactNode

export type EidosFileViewTabsProps = Omit<
  ComponentProps<typeof EidosFileViewSelector>,
  "request" | "triggerMode"
> & {
  plugins?: readonly EidosFilePlugin[]
  onExportCsv?: (view: EidosFileViewInfo) => Promise<void> | void
  onExportError?: (error: unknown) => void
  renderTab?: EidosFileViewTabRenderer
}

export function EidosFileViewTabs({
  plugins,
  onExportCsv,
  onExportError,
  renderTab,
  ...props
}: EidosFileViewTabsProps) {
  const { translate: t } = useEidosFileUI()
  const { views, activeView, disabled, onSelect } = props
  const rootRef = useRef<HTMLDivElement>(null)
  const requestIdRef = useRef(0)
  const [selectorRequest, setSelectorRequest] =
    useState<EidosFileViewSelectorRequest | null>(null)
  const [exportingViewId, setExportingViewId] = useState<string | null>(null)
  const gridViewCount = views.filter((view) => view.type === "grid").length

  const effectivePluginViews = useMemo<
    EidosFilePluginViewContribution[]
  >(() => {
    const settingsById = new Map(
      (plugins ?? []).flatMap((plugin) =>
        (plugin.views ?? []).flatMap((view) => {
          const id = eidosFilePluginContributionId(view.type)
          return id && view.settings ? ([[id, view.settings]] as const) : []
        })
      )
    )
    const withSettings = (views: readonly EidosFilePluginViewContribution[]) =>
      views.map((view) => ({
        ...view,
        settings: view.settings ?? settingsById.get(view.id),
      }))
    if (props.pluginViews && props.pluginViews.length > 0) {
      return withSettings(props.pluginViews)
    }
    if (props.extensionViews && props.extensionViews.length > 0) {
      return withSettings(props.extensionViews)
    }
    if (!plugins) return []
    return plugins.flatMap((p) =>
      (p.views ?? [])
        .filter((v) => eidosFilePluginContributionId(v.type) !== null)
        .map((v) => ({
          id: eidosFilePluginContributionId(v.type)!,
          displayName: v.label,
          description: v.description,
          icon: v.icon,
          settings: v.settings,
        }))
    )
  }, [props.pluginViews, props.extensionViews, plugins])

  const requestPanel = (
    view: EidosFileViewInfo,
    panel: EidosFileViewSelectorRequest["panel"],
    focusName = false
  ) => {
    const tabElement = Array.from(
      rootRef.current?.querySelectorAll<HTMLElement>(
        "[data-eidos-file-view-id]"
      ) ?? []
    ).find((candidate) => candidate.dataset.eidosFileViewId === view.id)
    if (!tabElement) return
    const rect = tabElement.getBoundingClientRect()
    requestIdRef.current += 1
    setSelectorRequest({
      anchorRect: {
        height: rect.height,
        left: rect.left,
        top: rect.top,
        width: rect.width,
      },
      returnFocus: () => tabElement.focus({ preventScroll: true }),
      focusName,
      panel,
      requestId: requestIdRef.current,
      viewId: view.id,
    })
  }

  return (
    <div ref={rootRef} className="contents">
      <EidosFileViewTabStrip
        plugins={plugins}
        views={views}
        activeViewId={activeView?.id}
        disabled={disabled}
        onSelect={onSelect}
        onReorder={props.onReorder}
        renderTab={(view, tab) => {
          const canDelete =
            !disabled &&
            views.length > 1 &&
            !(view.type === "grid" && gridViewCount <= 1)
          const actions: EidosFileViewTabActions = {
            canDelete,
            configure: () => {
              if (!disabled) requestPanel(view, "manage")
            },
            delete: () => {
              if (canDelete) requestPanel(view, "delete")
            },
            deleteDisabledReason: disabled
              ? t("View changes are unavailable while saving")
              : view.type === "grid" && gridViewCount <= 1
                ? t("A table must keep one Grid view")
                : views.length <= 1
                  ? t("A table must keep one view")
                  : undefined,
            disabled: Boolean(disabled),
            exportCsv:
              onExportCsv && view.queryStatus !== "unsupported"
                ? () => {
                    if (disabled || exportingViewId) return
                    setExportingViewId(view.id)
                    void Promise.resolve(onExportCsv(view))
                      .catch((error) => onExportError?.(error))
                      .finally(() => setExportingViewId(null))
                  }
                : undefined,
            exportingCsv: exportingViewId === view.id,
            rename: () => {
              if (!disabled) requestPanel(view, "manage", true)
            },
          }
          return renderTab ? (
            renderTab(view, tab, actions)
          ) : (
            <span
              className="contents"
              onContextMenu={(event) => {
                event.preventDefault()
                requestPanel(view, "actions")
              }}
              onClick={() => {
                if (view.id === activeView?.id) requestPanel(view, "actions")
              }}
            >
              {tab}
            </span>
          )
        }}
        afterTabs={
          <>
            <EidosFileViewSelector
              {...props}
              pluginViews={effectivePluginViews}
              viewAction={undefined}
              triggerMode="create"
            />
            <EidosFileViewSelector
              {...props}
              pluginViews={effectivePluginViews}
              onExportView={
                onExportCsv &&
                selectorRequest &&
                views.some(
                  (view) =>
                    view.id === selectorRequest.viewId &&
                    view.queryStatus !== "unsupported"
                )
                  ? async () => {
                      const view = views.find(
                        (candidate) => candidate.id === selectorRequest.viewId
                      )
                      if (!view) return
                      setExportingViewId(view.id)
                      try {
                        await onExportCsv(view)
                      } catch (error) {
                        onExportError?.(error)
                      } finally {
                        setExportingViewId(null)
                      }
                    }
                  : undefined
              }
              exportingView={Boolean(exportingViewId)}
              request={selectorRequest}
              triggerMode="context"
            />
          </>
        }
      />
    </div>
  )
}
