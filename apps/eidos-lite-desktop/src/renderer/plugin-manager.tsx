import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useId,
  useState,
  useRef,
  useMemo,
  type ReactNode,
} from "react"
import {
  Plus,
  Code2,
  Blocks,
  ChevronRight,
  LayoutGrid,
  List,
  Search,
  RotateCw,
} from "lucide-react"
import {
  type PluginEditorChoice,
  type PluginListing,
  type PluginMarketplace,
  type PluginInstallIntent,
  type PluginPackagePreview,
  canAssociateEditor,
  fileOpenViews,
  isPluginInstallActive,
  isPluginUpdateAvailable,
} from "../shared/plugins"
import { useEidosLiteI18n } from "./i18n"
import { PluginPage } from "./plugin-workspace"
import { PluginIcon, getPluginIconBadgeStyle } from "./plugin-icon"
import { PluginMarketplaceView } from "./plugin-marketplace"
import { ExtensionActions, ExtensionDetails, NpmInstallForm } from "./agent"
import type {
  ExtensionInfo,
  ExtensionAction,
} from "../shared/agent/pi-extensions"
import { PluginDropZone } from "./plugin-drop-zone"
import { isMarkdownTextFile } from "./text-editor-options"
import { localizePluginManifest } from "@eidos.space/plugin-runtime/i18n"
import { localizeMarketplacePlugin } from "./plugin-localization"
import { usePluginInstallTasks } from "./use-plugin-install-tasks"

type PluginTab = "enabled" | "installed" | "marketplace"
function piId(item: ExtensionInfo) {
  return item.npm ? "pi:npm:" + item.npm.name : "pi:file:" + item.name
}
const PluginDetailView = lazy(async () => {
  const module = await import("./plugin-detail-view")
  return { default: module.PluginDetailView }
})

export function PluginManager({
  spaceAvailable = false,
  spaceId,
  spaceName,
  onOpenPage,
  onNewSkill,
  variant = "page",
  builtins: nativeBuiltins = [],
  selectedPluginId,
  onSelectPlugin,
  onUninstalled,
  onPluginNameChange,
  installRequest,
}: {
  spaceAvailable?: boolean
  spaceId?: string
  spaceName?: string
  onOpenPage?(key: string): void
  onNewSkill?(name: string): void
  variant?: "page" | "settings"
  builtins?: {
    id: string
    name: string
    description?: string
    enabled: boolean
    details: ReactNode
  }[]
  selectedPluginId?: string | null
  onSelectPlugin?(id: string | null, name?: string | null): void
  onUninstalled?(id: string): void
  onPluginNameChange?(name: string | null): void
  installRequest?: PluginInstallIntent | null
}) {
  const { t, locale } = useEidosLiteI18n()
  const buttonClass = variant === "settings" ? "settings-button" : undefined
  const id = useId()
  const [tab, setTab] = useState<PluginTab>(
    spaceAvailable ? "enabled" : "installed"
  )
  const [listing, setListing] = useState<PluginListing | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [packageError, setPackageError] = useState<{
    token: string
    message: string
  } | null>(null)
  const [busy, setBusy] = useState(false)
  const [uninstallingPlugin, setUninstallingPlugin] = useState<
    PluginListing["plugins"][number] | null
  >(null)
  const [internalSelected, setInternalSelected] = useState<string | null>(null)
  const selected =
    selectedPluginId !== undefined ? selectedPluginId : internalSelected
  const currentSelection = useRef(selected)
  currentSelection.current = selected
  const setSelected = useCallback(
    (nextId: string | null, name?: string | null) => {
      if (selectedPluginId === undefined) {
        setInternalSelected(nextId)
      }
      onSelectPlugin?.(nextId, name)
    },
    [selectedPluginId, onSelectPlugin]
  )
  const [layout, setLayout] = useState<"card" | "list">(() => {
    try {
      const saved = localStorage.getItem("eidos:plugin-layout")
      return saved === "list" || saved === "card" ? saved : "card"
    } catch {
      return "card"
    }
  })
  const updateLayout = (mode: "card" | "list") => {
    setLayout(mode)
    try {
      localStorage.setItem("eidos:plugin-layout", mode)
    } catch {}
  }
  const surface = useRef<HTMLDivElement>(null)
  const previousSelection = useRef<{
    id: string
    token?: string
    local: boolean
  } | null>(null)
  const refresh = useCallback(async () => {
    if (window.eidosLite.listPlugins)
      setListing(await window.eidosLite.listPlugins())
  }, [])
  useEffect(() => {
    const update = () =>
      void refresh().catch((error) => setError(String(error)))
    update()
    return window.eidosLite.onPluginEvent?.(({ event }) => {
      if (event.observation === "host.catalog") update()
    })
  }, [refresh])
  const run = async (action: () => Promise<unknown>) => {
    setBusy(true)
    setError(null)
    try {
      await action()
      await refresh()
      window.dispatchEvent(new Event("eidos-plugins-changed"))
    } catch (error) {
      setError(error instanceof Error ? error.message : String(error))
    } finally {
      setBusy(false)
    }
  }
  const [search, setSearch] = useState("")
  const piEnabled = nativeBuiltins.some(
    (item) => item.id === "builtin.agent" && item.enabled
  )

  const [extensions, setExtensions] = useState<ExtensionInfo[]>([])
  const [installMode, setInstallMode] = useState<"choose" | "npm" | null>(null)
  const [piBusy, setPiBusy] = useState(false)
  const piGeneration = useRef(0)
  const loadPi = useCallback(async (action?: ExtensionAction) => {
    const generation = ++piGeneration.current
    const next = await window.eidosLite.piExtensions(action)
    if (generation === piGeneration.current) setExtensions(next.items)
    return next.items
  }, [])
  useEffect(() => {
    if (!piEnabled || !window.eidosLite.piExtensions) {
      setExtensions([])
      setInstallMode(null)
      return
    }
    const update = () => void loadPi().catch((e) => setError(String(e)))
    update()
    window.addEventListener("focus", update)
    return () => {
      piGeneration.current++
      window.removeEventListener("focus", update)
    }
  }, [piEnabled, loadPi, selected])
  const managePi = async (action: ExtensionAction) => {
    setPiBusy(true)
    setError(null)
    try {
      const items = await loadPi(action)
      if (action.type === "install") {
        setInstallMode(null)
        setSearch("")
        setTab("installed")
        const added = items.find(
          (e) => !extensions.some((prev) => piId(prev) === piId(e))
        )
        if (added && !currentSelection.current)
          setSelected(piId(added), added.npm?.name ?? added.name)
      }
      if (
        action.type === "uninstall" &&
        selected &&
        currentSelection.current === selected &&
        surface.current
      ) {
        if (onUninstalled) onUninstalled(selected)
        else setSelected(null)
      }
    } catch (e) {
      setError(String(e))
    } finally {
      setPiBusy(false)
    }
  }
  const builtins: ((typeof nativeBuiltins)[number] & { pi?: ExtensionInfo })[] =
    [
      ...nativeBuiltins,
      ...(piEnabled ? extensions : []).map((item) => ({
        id: piId(item),
        name: item.npm?.name ?? item.name,
        enabled: item.enabled,
        pi: item,
        description: t(
          "Add tools and commands to Full access chats across Spaces."
        ),
        details: <ExtensionDetails item={item} />,
      })),
    ]
  const entryLabel = (item: (typeof builtins)[number]) =>
    item.pi ? t("Pi extension") : t("Built-in")
  const entryMeta = (item: (typeof builtins)[number]) =>
    item.pi
      ? [
          item.pi.npm && "npm · " + item.pi.npm.version,
          item.pi.capabilities &&
            t("Tools") + " " + item.pi.capabilities.tools.length,
          item.pi.capabilities &&
            t("Commands") + " " + item.pi.capabilities.commands.length,
        ]
          .filter(Boolean)
          .join(" · ") || t("Full access only")
      : item.id

  function contributions(
    manifest: PluginListing["plugins"][number]["manifest"]
  ) {
    return [
      manifest.agent?.observe ? "Pite activity" : "",
      manifest.agent?.tools?.length
        ? "Pite Tools · " + manifest.agent.tools.length
        : "",
      manifest.agent?.skills?.length
        ? t("Skills") + " · " + manifest.agent.skills.length
        : "",
      manifest.ai?.length ? t("Models") + " · " + manifest.ai.join(", ") : "",
      manifest.eidosFiles
        ? t("Eidos files") +
          " · " +
          [
            manifest.eidosFiles.write ? t("Read and write") : t("Read only"),
            manifest.eidosFiles.attachments ? t("Attachments") : "",
          ]
            .filter(Boolean)
            .join(", ")
        : "",
    ]
      .filter(Boolean)
      .join("  ·  ")
  }
  const [rawMarketplace, setMarketplace] = useState<PluginMarketplace | null>(
    null
  )
  const marketplace = useMemo(
    () =>
      rawMarketplace
        ? {
            ...rawMarketplace,
            plugins: rawMarketplace.plugins.map((plugin) =>
              localizeMarketplacePlugin(plugin, locale)
            ),
          }
        : null,
    [rawMarketplace, locale]
  )
  const [marketplaceLoading, setMarketplaceLoading] = useState(true)
  const [marketplaceError, setMarketplaceError] = useState("")
  const loadMarketplace = useCallback(async (refresh = false) => {
    setMarketplaceLoading(true)
    setMarketplaceError("")
    try {
      setMarketplace(await window.eidosLite.pluginMarketplace(refresh))
    } catch (error) {
      setMarketplaceError(String(error))
    } finally {
      setMarketplaceLoading(false)
    }
  }, [])
  useEffect(() => {
    void loadMarketplace()
  }, [loadMarketplace])

  const installTasks = usePluginInstallTasks()
  const [packagePreviews, setPackagePreviews] = useState<
    PluginPackagePreview[]
  >([])
  const previewRevision = useRef(0)
  const [packageSelection, setPackageSelection] = useState<{
    sequence?: number
    token?: string
  }>(() => ({
    sequence: installRequest?.sequence,
    token: installRequest?.package?.token,
  }))
  const packageToken =
    packageSelection.sequence === installRequest?.sequence
      ? packageSelection.token
      : installRequest?.package?.token
  useEffect(() => {
    let active = true
    const revision = previewRevision.current
    void window.eidosLite
      .getPluginPackagePreviews?.()
      .then((previews) => {
        if (active && revision === previewRevision.current)
          setPackagePreviews(previews)
      })
      .catch(() => {})
    return () => {
      active = false
    }
  }, [installRequest])
  const installMarketplacePlugin = useCallback((id: string) => {
    // The main process owns the queue and reports failures even after navigation.
    setError(null)
    void window.eidosLite
      .installMarketplacePlugin(id)
      .catch((cause: unknown) =>
        setError(cause instanceof Error ? cause.message : String(cause))
      )
  }, [])

  useEffect(() => {
    if (!installRequest || selectedPluginId !== undefined) return
    setTab("marketplace")
    setSelected(installRequest.id)
  }, [installRequest, selectedPluginId, setSelected])

  const query = search.trim().toLowerCase()
  const matchesSearch = (
    itemId: string,
    itemName: string,
    itemDesc?: string
  ) => {
    if (!query) return true
    return (
      itemName.toLowerCase().includes(query) ||
      itemId.toLowerCase().includes(query) ||
      Boolean(itemDesc && itemDesc.toLowerCase().includes(query))
    )
  }

  const plugins = useMemo(
    () =>
      (listing?.plugins ?? []).map((plugin) =>
        plugin.localization
          ? {
              ...plugin,
              manifest: localizePluginManifest(
                plugin.sourceManifest ?? plugin.manifest,
                plugin.localization,
                locale === "zh" ? "zh-CN" : locale
              ),
            }
          : plugin
      ),
    [listing, locale]
  )
  const filteredPlugins = plugins.filter((item) => {
    const matched = marketplace?.plugins.find((p) => p.id === item.manifest.id)
    const desc =
      item.manifest.description?.trim() || matched?.description?.trim()
    return matchesSearch(
      item.manifest.id,
      item.manifest.name,
      [
        desc,
        contributions(item.manifest),
        ...(item.manifest.agent?.tools ?? []).map((tool) => tool.id),
        ...(item.manifest.agent?.skills ?? []).map((skill) => skill.id),
      ].join(" ")
    )
  })

  const enabled = plugins.filter(
    (plugin) => plugin.enabled && !plugin.manifest.theme
  )
  const filteredEnabled = filteredPlugins.filter(
    (plugin) => plugin.enabled && !plugin.manifest.theme
  )
  const visible = tab === "enabled" ? filteredEnabled : filteredPlugins

  const filteredBuiltins = builtins.filter((item) =>
    matchesSearch(
      item.id,
      item.name,
      item.pi
        ? [
            entryLabel(item),
            ...(item.pi.capabilities?.tools ?? []),
            ...(item.pi.capabilities?.commands ?? []).map((c) => "/pi:" + c),
          ].join(" ")
        : undefined
    )
  )
  const visibleBuiltins =
    tab === "enabled"
      ? filteredBuiltins.filter((item) => item.enabled)
      : filteredBuiltins

  const builtin = builtins.find((item) => item.id === selected)
  const plugin =
    plugins.find((item) => item.manifest.id === selected) ??
    (uninstallingPlugin?.manifest.id === selected
      ? uninstallingPlugin
      : undefined)
  const packagePreview =
    packagePreviews.find(
      (preview) =>
        preview.token === packageToken && preview.manifest.id === selected
    ) ??
    (!plugin
      ? packagePreviews.find((preview) => preview.manifest.id === selected)
      : undefined)
  const currentPackageToken = useRef<string | undefined>(undefined)
  currentPackageToken.current = packagePreview?.token
  useEffect(() => {
    const previous = previousSelection.current
    if (selected) {
      if (selected !== previous?.id)
        surface.current?.querySelector<HTMLElement>("h1")?.focus()
    } else if (previous) {
      const buttons = Array.from(
        surface.current?.querySelectorAll<HTMLButtonElement>(
          "[data-plugin-id]"
        ) ?? []
      )
      const packageButton = previous.token
        ? buttons.find(
            (button) => button.dataset.pluginPackageToken === previous.token
          )
        : undefined
      const target =
        packageButton ??
        buttons.find((button) => button.dataset.pluginId === previous.id)
      if (
        !target &&
        previous.local &&
        tab !== "installed" &&
        filteredPlugins.some((item) => item.manifest.id === previous.id)
      ) {
        setTab("installed")
        return
      }
      ;(
        target ??
        surface.current?.querySelector<HTMLInputElement>('input[type="search"]')
      )?.focus()
    }
    previousSelection.current = selected
      ? {
          id: selected,
          token: packagePreview?.token,
          local:
            Boolean(packagePreview) ||
            Boolean(previous?.id === selected && previous.local),
        }
      : null
  }, [selected, packagePreview?.token, tab, filteredPlugins])
  const restoreDetailFocus = useRef(false)
  useEffect(() => {
    if (restoreDetailFocus.current) {
      surface.current?.querySelector<HTMLElement>("h1")?.focus()
      restoreDetailFocus.current = false
    }
  }, [selected, packagePreview?.token])
  const pendingPackages = packagePreviews.filter(
    (preview) =>
      !plugins.some(
        (installed) =>
          installed.manifest.id === preview.manifest.id &&
          installed.hash === preview.hash
      )
  )
  const selectedTask = selected ? installTasks[selected] : undefined
  const matchingTask = packagePreview
    ? selectedTask?.packageToken === packagePreview.token
      ? selectedTask
      : undefined
    : selectedTask?.packageToken
      ? undefined
      : selectedTask

  const updatablePlugins = useMemo(() => {
    if (!listing?.plugins || !marketplace?.plugins) return []
    return listing.plugins.filter((p) => {
      const match = marketplace.plugins.find((m) => m.id === p.manifest.id)
      return match && isPluginUpdateAvailable(p.manifest.version, match.version)
    })
  }, [listing, marketplace])

  const handleUpdateAll = useCallback(() => {
    for (const p of updatablePlugins) {
      installMarketplacePlugin(p.manifest.id)
    }
  }, [updatablePlugins, installMarketplacePlugin])

  const tabs: {
    key: PluginTab
    label: string
    count?: number
    updateCount?: number
  }[] = [
    ...(spaceAvailable
      ? [
          {
            key: "enabled" as const,
            label: t("Enabled"),
            count: query
              ? filteredEnabled.length +
                visibleBuiltins.filter((item) => item.enabled).length
              : enabled.length + builtins.filter((item) => item.enabled).length,
          },
        ]
      : []),
    {
      key: "installed",
      label: t("Installed"),
      count: query
        ? filteredPlugins.length + filteredBuiltins.length
        : plugins.length + builtins.length,
      updateCount: updatablePlugins.length,
    },
    { key: "marketplace", label: t("Marketplace") },
  ]

  const matchedMarketplacePlugin = !packagePreview
    ? marketplace?.plugins.find(
        (p) => p.id === (plugin?.manifest.id ?? selected)
      )
    : undefined
  const displayName =
    (packagePreview
      ? (packagePreview.localization
          ? localizePluginManifest(
              packagePreview.manifest,
              packagePreview.localization,
              locale === "zh" ? "zh-CN" : locale
            )
          : packagePreview.manifest
        ).name
      : undefined) ??
    builtin?.name ??
    plugin?.manifest.name ??
    matchedMarketplacePlugin?.name ??
    selected

  useEffect(() => {
    onPluginNameChange?.(selected ? displayName : null)
  }, [selected, displayName, onPluginNameChange])

  const withDropZone = (content: ReactNode) => (
    <PluginDropZone
      busy={busy}
      install={(files) =>
        run(async () => {
          for (const file of files)
            await window.eidosLite.installDroppedPlugin(file)
        })
      }
    >
      {content}
    </PluginDropZone>
  )

  if (
    selected &&
    (builtin || plugin || matchedMarketplacePlugin || packagePreview)
  ) {
    const fileViews =
      spaceId && spaceAvailable && plugin?.enabled
        ? [...fileOpenViews(plugin.manifest)].filter(({ extension }) =>
            canAssociateEditor(extension)
          )
        : []
    const associations = listing?.space?.associations
    const fileDefaults = [
      ...new Set(
        fileViews
          .filter(
            ({ extension, view }) =>
              associations?.[extension] === `${selected}/${view.id}`
          )
          .map(({ extension }) => extension)
      ),
    ].sort()
    const settingsExtension =
      fileDefaults[0] ?? fileViews.map(({ extension }) => extension).sort()[0]
    return withDropZone(
      <div ref={surface}>
        <Suspense
          fallback={
            <div className="plugin-manager-empty" role="status">
              {t("Loading…")}
            </div>
          }
        >
          <PluginDetailView
            key={`${selected}/${packagePreview?.token ?? "installed"}`}
            plugin={plugin}
            packagePreview={packagePreview}
            builtin={builtin}
            compatibilityActions={
              builtin?.pi && (
                <ExtensionActions
                  item={builtin.pi}
                  busy={piBusy}
                  refresh={managePi}
                />
              )
            }
            marketplacePlugin={matchedMarketplacePlugin}
            spaceAvailable={spaceAvailable}
            installSpaceName={spaceName}
            fileDefaults={fileDefaults}
            busy={
              busy ||
              Boolean(
                packagePreview &&
                isPluginInstallActive(selectedTask) &&
                !matchingTask
              )
            }
            installTask={
              isPluginInstallActive(matchingTask) ? matchingTask : undefined
            }
            installDisabled={
              !packagePreview &&
              Boolean(
                marketplace?.cached ||
                (isPluginInstallActive(selectedTask) && !matchingTask)
              )
            }
            error={
              matchingTask?.error ??
              (packagePreview && packageError?.token === packagePreview.token
                ? packageError.message
                : error)
            }
            variant={variant}
            onBack={() => setSelected(null)}
            onOpenPage={onOpenPage}
            onOpenFileSettings={
              settingsExtension
                ? () => {
                    void window.eidosLite
                      .openSpaceFileEditorSettings(settingsExtension)
                      .catch((cause) =>
                        setError(
                          cause instanceof Error ? cause.message : String(cause)
                        )
                      )
                  }
                : undefined
            }
            onInstall={() => {
              if (packagePreview) {
                setError(null)
                setPackageError(null)
                void window.eidosLite
                  .installPreparedPlugin(packagePreview.token)
                  .then(async (installed) => {
                    if (!installed) return
                    const previews =
                      await window.eidosLite.getPluginPackagePreviews()
                    if (
                      previews.some(
                        (item) => item.token === packagePreview.token
                      )
                    )
                      return
                    await refresh().catch((cause: unknown) =>
                      setError(
                        cause instanceof Error ? cause.message : String(cause)
                      )
                    )
                    previewRevision.current++
                    const remaining = new Set(
                      previews.map((item) => item.token)
                    )
                    restoreDetailFocus.current =
                      currentPackageToken.current === packagePreview.token &&
                      Boolean(surface.current?.contains(document.activeElement))
                    setPackagePreviews((previous) =>
                      previous.filter(
                        (item) =>
                          item.manifest.id !== packagePreview.manifest.id ||
                          item.hash !== packagePreview.hash ||
                          remaining.has(item.token)
                      )
                    )
                    setPackageSelection((previous) =>
                      previous.sequence === installRequest?.sequence &&
                      previous.token === packagePreview.token
                        ? { sequence: previous.sequence }
                        : previous
                    )
                  })
                  .catch((cause: unknown) =>
                    setPackageError({
                      token: packagePreview.token,
                      message:
                        cause instanceof Error ? cause.message : String(cause),
                    })
                  )
                return
              }
              const id = plugin?.manifest.id ?? matchedMarketplacePlugin?.id
              if (!id) return
              installMarketplacePlugin(id)
            }}
            onToggleEnable={() => {
              if (!plugin) return
              return run(() =>
                window.eidosLite.setPluginEnabled(
                  plugin.manifest.id,
                  !plugin.enabled
                )
              )
            }}
            onSelectTheme={() => {
              if (!plugin?.manifest.theme) return
              return run(() =>
                window.eidosLite.selectPluginTheme(
                  listing?.activeThemeId === plugin.manifest.id
                    ? null
                    : plugin.manifest.id
                )
              )
            }}
            onUninstall={() => {
              if (!plugin) return
              const id = plugin.manifest.id
              return run(async () => {
                // The catalog event can arrive before uninstall IPC resolves.
                setUninstallingPlugin(plugin)
                try {
                  if (!(await window.eidosLite.uninstallPlugin(id))) return
                  setListing(
                    (current) =>
                      current && {
                        ...current,
                        plugins: current.plugins.filter(
                          (item) => item.manifest.id !== id
                        ),
                      }
                  )
                  if (currentSelection.current !== id || !surface.current)
                    return
                  if (onUninstalled) onUninstalled(id)
                  else setSelected(null)
                } finally {
                  setUninstallingPlugin(null)
                }
              })
            }}
          />
        </Suspense>
      </div>
    )
  }
  if (selected)
    return withDropZone(
      <div className="plugin-manager-empty">
        <button
          type="button"
          className="settings-button"
          onClick={() => setSelected(null)}
        >
          {t("Back")}
        </button>
        <p role={marketplaceLoading ? "status" : "alert"}>
          {marketplaceLoading
            ? t("Loading plugins…")
            : marketplaceError || t("Plugin unavailable")}
        </p>
        {!marketplaceLoading && (
          <button
            type="button"
            className="settings-button"
            onClick={() => void loadMarketplace(true)}
          >
            {t("Retry")}
          </button>
        )}
      </div>
    )
  return withDropZone(
    <div
      ref={surface}
      className={`plugin-manager${variant === "settings" ? " plugin-manager-settings" : ""}`}
    >
      <header className="plugin-manager-heading">
        <div>
          <h1>{t("Plugins")}</h1>
          <p>
            {spaceAvailable
              ? t(
                  "Enable plugins for this Space. Install once, use across Spaces."
                )
              : t(
                  "Plugins are installed once for this device. Open a Space to enable and configure them."
                )}
          </p>
        </div>
        <div className="plugin-manager-actions">
          {!piEnabled && (
            <button
              className={`settings-button ${buttonClass ?? ""}`.trim()}
              type="button"
              disabled={busy}
              onClick={() =>
                void run(() => window.eidosLite.installPlugin(true))
              }
            >
              <Code2 size={13} aria-hidden="true" />
              <span>{t("Load development source…")}</span>
            </button>
          )}
          <button
            className={`settings-button settings-button-primary ${buttonClass ?? ""}`.trim()}
            type="button"
            disabled={busy}
            aria-expanded={piEnabled ? !!installMode : undefined}
            onClick={() =>
              piEnabled
                ? setInstallMode(installMode ? null : "choose")
                : void run(() => window.eidosLite.installPlugin())
            }
          >
            <Plus size={13} aria-hidden="true" />
            <span>{t("Install plugin…")}</span>
          </button>
        </div>
      </header>
      {piEnabled && installMode && (
        <div className="agent-skills pi-install-options">
          {installMode === "npm" ? (
            <NpmInstallForm
              busy={piBusy}
              install={(spec) => void managePi({ type: "install", spec })}
              cancel={() => setInstallMode(null)}
            />
          ) : (
            <div className="agent-skills-bar">
              <button
                className="settings-button"
                onClick={() => {
                  setInstallMode(null)
                  void run(() => window.eidosLite.installPlugin())
                }}
              >
                {t("Local package")}
              </button>
              <button
                className="settings-button"
                onClick={() => setInstallMode("npm")}
              >
                {t("Install from npm")}
              </button>
              <button
                className="settings-button settings-button-quiet"
                onClick={() => {
                  setInstallMode(null)
                  void run(() => window.eidosLite.installPlugin(true))
                }}
              >
                <Code2 size={13} />
                {t("Load development source…")}
              </button>
            </div>
          )}
        </div>
      )}
      {pendingPackages.length > 0 && (
        <div
          className={`plugin-manager-list${variant === "settings" ? " settings-group" : ""}`}
          role="group"
          aria-label={t(
            pendingPackages.some((preview) => preview.githubRepository)
              ? "Packages awaiting review"
              : "Local packages awaiting review"
          )}
        >
          {pendingPackages.map((preview) => {
            const manifest = preview.localization
              ? localizePluginManifest(
                  preview.manifest,
                  preview.localization,
                  locale === "zh" ? "zh-CN" : locale
                )
              : preview.manifest
            if (!matchesSearch(manifest.id, manifest.name, preview.filename))
              return null
            return (
              <button
                key={preview.token}
                type="button"
                className={`${variant === "settings" ? "settings-row" : "plugin-manager-row"} plugin-list-entry`}
                data-plugin-id={manifest.id}
                data-plugin-package-token={preview.token}
                aria-label={`${manifest.name} v${manifest.version} · ${preview.filename}`}
                onClick={() => {
                  setPackageSelection({
                    sequence: installRequest?.sequence,
                    token: preview.token,
                  })
                  setSelected(manifest.id, manifest.name)
                }}
              >
                <div
                  className="plugin-row-icon-box"
                  style={getPluginIconBadgeStyle(
                    manifest.id,
                    manifest.name,
                    manifest.icon
                  )}
                >
                  <PluginIcon
                    icon={manifest.icon}
                    name={manifest.name}
                    id={manifest.id}
                    className="plugin-manager-icon"
                  />
                </div>
                <div
                  className={`${variant === "settings" ? "settings-row-copy " : ""}plugin-manager-copy`}
                >
                  <div className="plugin-row-title-line">
                    <strong>{manifest.name}</strong>
                  </div>
                  <div className="plugin-row-meta-line">
                    <span className="plugin-pill-version">
                      v{manifest.version}
                    </span>
                    <span className="plugin-pill-status">
                      {preview.githubRepository ? "GitHub" : t("Local package")}
                    </span>
                    <span className="plugin-row-desc">{preview.filename}</span>
                  </div>
                </div>
                <ChevronRight
                  className="plugin-row-chevron"
                  aria-hidden="true"
                />
              </button>
            )
          })}
        </div>
      )}
      <div className="plugin-manager-toolbar-row">
        <div
          className="plugin-manager-tabs"
          role="tablist"
          aria-label={t("Plugins")}
        >
          {tabs.map((item, index) => (
            <button
              key={item.key}
              type="button"
              role="tab"
              id={`${id}-${item.key}`}
              aria-controls={`${id}-panel`}
              aria-selected={tab === item.key}
              tabIndex={tab === item.key ? 0 : -1}
              onClick={() => setTab(item.key)}
              onKeyDown={(event) => {
                let next = index
                if (event.key === "ArrowRight") next = (index + 1) % tabs.length
                else if (event.key === "ArrowLeft")
                  next = (index + tabs.length - 1) % tabs.length
                else if (event.key === "Home") next = 0
                else if (event.key === "End") next = tabs.length - 1
                else return
                event.preventDefault()
                setTab(tabs[next].key)
                event.currentTarget.parentElement
                  ?.querySelectorAll<HTMLButtonElement>('[role="tab"]')
                  [next]?.focus()
              }}
            >
              {item.label}
              {item.count !== undefined && listing && <span>{item.count}</span>}
              {item.updateCount !== undefined && item.updateCount > 0 && (
                <span
                  className="plugin-tab-update-badge"
                  title={t("Update available")}
                >
                  {item.updateCount}
                </span>
              )}
            </button>
          ))}
        </div>

        <div className="plugin-manager-toolbar-actions">
          <div className="plugin-search-box">
            <Search
              size={13}
              className="plugin-search-icon"
              aria-hidden="true"
            />
            <input
              type="search"
              aria-label={t("Search plugins")}
              placeholder={t("Search plugins")}
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Escape") {
                  setSearch("")
                  event.currentTarget.blur()
                }
              }}
              className="plugin-search-input"
            />
          </div>

          <div
            className="plugin-layout-toggle"
            role="group"
            aria-label={t("Layout")}
          >
            <button
              type="button"
              className={`plugin-layout-btn${layout === "card" ? " is-active" : ""}`}
              aria-pressed={layout === "card"}
              aria-label={t("Card view")}
              title={t("Card view")}
              onClick={() => updateLayout("card")}
            >
              <LayoutGrid size={14} aria-hidden="true" />
            </button>
            <button
              type="button"
              className={`plugin-layout-btn${layout === "list" ? " is-active" : ""}`}
              aria-pressed={layout === "list"}
              aria-label={t("List view")}
              title={t("List view")}
              onClick={() => updateLayout("list")}
            >
              <List size={14} aria-hidden="true" />
            </button>
          </div>
        </div>
      </div>
      {error && (
        <p className="plugin-manager-error" role="alert">
          {error}
        </p>
      )}
      <section
        id={`${id}-panel`}
        role="tabpanel"
        aria-labelledby={`${id}-${tab}`}
        tabIndex={0}
      >
        {tab === "marketplace" ? (
          <PluginMarketplaceView
            onNewSkill={onNewSkill}
            listing={listing}
            busy={busy}
            catalog={marketplace}
            loading={marketplaceLoading}
            error={marketplaceError}
            refreshing={marketplaceLoading}
            onRefresh={() => void loadMarketplace(true)}
            installTasks={installTasks}
            onInstall={(id) => installMarketplacePlugin(id)}
            layout={layout}
            search={search}
            onSelectPlugin={(id, name) => setSelected(id, name)}
          />
        ) : (
          <>
            <div className="plugin-manager-tab-header">
              <p className="plugin-manager-caption">
                {tab === "enabled"
                  ? t("Only plugins enabled in this Space appear here.")
                  : t(
                      "Installed on this device. Ordinary plugins are enabled per Space; themes apply to this device."
                    )}
              </p>
              {tab === "installed" && updatablePlugins.length > 0 && (
                <button
                  className="settings-button settings-button-primary settings-button-compact plugin-update-all-btn"
                  type="button"
                  disabled={updatablePlugins.some(
                    (p) =>
                      installTasks[p.manifest.id]?.status === "downloading" ||
                      installTasks[p.manifest.id]?.status === "installing"
                  )}
                  onClick={handleUpdateAll}
                >
                  <RotateCw size={12} aria-hidden="true" />
                  <span>
                    {t("Update all")} ({updatablePlugins.length})
                  </span>
                </button>
              )}
            </div>
            {listing &&
              visible.length === 0 &&
              visibleBuiltins.length === 0 && (
                <div className="plugin-manager-empty">
                  {query ? (
                    <>
                      <h2>{t("No plugins found")}</h2>
                      <p>{search ? `“${search}”` : null}</p>
                      <button
                        className="settings-button"
                        type="button"
                        onClick={() => setSearch("")}
                      >
                        {t("Clear search")}
                      </button>
                    </>
                  ) : (
                    <>
                      <h2>
                        {tab === "enabled"
                          ? t("No plugins enabled in this Space")
                          : t("No plugins installed")}
                      </h2>
                      <p>
                        {tab === "enabled"
                          ? t("Choose an installed plugin to enable it here.")
                          : t(
                              "Explore and install plugins from the Marketplace to get started."
                            )}
                      </p>
                      {tab === "enabled" ? (
                        <button
                          className="settings-button settings-button-primary"
                          type="button"
                          onClick={() => setTab("installed")}
                        >
                          {t("Browse installed plugins")}
                        </button>
                      ) : (
                        <button
                          className="settings-button settings-button-primary"
                          type="button"
                          onClick={() => setTab("marketplace")}
                        >
                          {t("Browse Marketplace")}
                        </button>
                      )}
                    </>
                  )}
                </div>
              )}
            {layout === "card" ? (
              <div className="plugin-manager-grid">
                {visibleBuiltins.map((item) => (
                  <button
                    type="button"
                    className="plugin-card plugin-list-entry"
                    key={item.id}
                    data-plugin-id={item.id}
                    aria-label={item.name}
                    onClick={() => setSelected(item.id, item.name)}
                  >
                    <div className="plugin-card-header">
                      <div
                        className="plugin-card-icon-box"
                        style={getPluginIconBadgeStyle(item.id, item.name)}
                      >
                        <Blocks
                          className="plugin-manager-icon"
                          aria-hidden="true"
                        />
                      </div>
                      <div className="plugin-card-title-group">
                        <strong className="plugin-card-title">
                          {item.name}
                        </strong>
                        <span className="plugin-card-id">
                          {entryMeta(item)}
                        </span>
                      </div>
                    </div>
                    <div className="plugin-card-footer">
                      <div className="plugin-card-badges">
                        <span className="plugin-pill-status is-builtin">
                          {entryLabel(item)}
                        </span>
                        <span
                          className={`plugin-pill-status ${
                            item.enabled ? "is-enabled" : "is-disabled"
                          }`}
                        >
                          {item.enabled ? t("Enabled") : t("Disabled")}
                        </span>
                      </div>
                      <ChevronRight
                        className="plugin-card-chevron"
                        aria-hidden="true"
                      />
                    </div>
                  </button>
                ))}
                {visible.map((plugin) => {
                  const matched = marketplace?.plugins.find(
                    (p) => p.id === plugin.manifest.id
                  )
                  const hasUpdate = Boolean(
                    matched &&
                    isPluginUpdateAvailable(
                      plugin.manifest.version,
                      matched.version
                    )
                  )
                  const desc =
                    plugin.manifest.description?.trim() ||
                    matched?.description?.trim()
                  return (
                    <button
                      type="button"
                      onClick={() =>
                        setSelected(plugin.manifest.id, plugin.manifest.name)
                      }
                      aria-label={plugin.manifest.name}
                      className="plugin-card plugin-list-entry"
                      key={plugin.manifest.id}
                      data-plugin-id={plugin.manifest.id}
                    >
                      <div className="plugin-card-header">
                        <div
                          className="plugin-card-icon-box"
                          style={getPluginIconBadgeStyle(
                            plugin.manifest.id,
                            plugin.manifest.name,
                            plugin.manifest.icon
                          )}
                        >
                          <PluginIcon
                            icon={plugin.manifest.icon}
                            name={plugin.manifest.name}
                            id={plugin.manifest.id}
                            className="plugin-manager-icon"
                          />
                        </div>
                        <div className="plugin-card-title-group">
                          <strong className="plugin-card-title">
                            {plugin.manifest.name}
                          </strong>
                          <span className="plugin-card-id">
                            {plugin.manifest.id}
                          </span>
                          {plugin.manifest.agent && (
                            <small>{contributions(plugin.manifest)}</small>
                          )}
                        </div>
                      </div>
                      {desc ? <p className="plugin-card-desc">{desc}</p> : null}
                      <div className="plugin-card-footer">
                        <div className="plugin-card-badges">
                          <span className="plugin-pill-version">
                            v{plugin.manifest.version}
                          </span>
                          {hasUpdate ? (
                            <span className="plugin-pill-status is-update">
                              {t("Update available")}
                            </span>
                          ) : null}
                          {plugin.developmentPath ? (
                            <span className="plugin-pill-status is-dev">
                              {t("Development")}
                            </span>
                          ) : null}
                          {plugin.manifest.theme ? (
                            <span className="plugin-pill-status">
                              {t("Theme")}
                            </span>
                          ) : null}
                          {plugin.unavailable ? (
                            <span className="plugin-pill-status is-disabled">
                              {t("Unavailable")}
                            </span>
                          ) : null}
                          {plugin.enabled ? (
                            <span className="plugin-pill-status is-enabled">
                              {t(
                                plugin.manifest.theme
                                  ? "Active theme"
                                  : "Enabled"
                              )}
                            </span>
                          ) : null}
                        </div>
                        <ChevronRight
                          className="plugin-card-chevron"
                          aria-hidden="true"
                        />
                      </div>
                    </button>
                  )
                })}
              </div>
            ) : (
              <div
                className={`plugin-manager-list${variant === "settings" && (visible.length || (tab === "installed" && filteredBuiltins.length)) ? " settings-group" : ""}`}
              >
                {visibleBuiltins.map((item) => (
                  <button
                    type="button"
                    className={
                      variant === "settings"
                        ? "settings-row plugin-list-entry"
                        : "plugin-manager-row plugin-list-entry"
                    }
                    key={item.id}
                    data-plugin-id={item.id}
                    aria-label={item.name}
                    onClick={() => setSelected(item.id, item.name)}
                  >
                    <div
                      className="plugin-row-icon-box"
                      style={getPluginIconBadgeStyle(item.id, item.name)}
                    >
                      <Blocks
                        className="plugin-manager-icon"
                        aria-hidden="true"
                      />
                    </div>
                    <div
                      className={
                        variant === "settings"
                          ? "settings-row-copy plugin-manager-copy"
                          : "plugin-manager-copy"
                      }
                    >
                      <div className="plugin-row-title-line">
                        <strong>{item.name}</strong>
                        <span className="plugin-row-id">{entryMeta(item)}</span>
                      </div>
                      <div className="plugin-row-meta-line">
                        <span className="plugin-pill-status is-builtin">
                          {entryLabel(item)}
                        </span>
                        <span
                          className={`plugin-pill-status ${
                            item.enabled ? "is-enabled" : "is-disabled"
                          }`}
                        >
                          {item.enabled ? t("Enabled") : t("Disabled")}
                        </span>
                      </div>
                    </div>
                    <ChevronRight
                      className="plugin-row-chevron"
                      aria-hidden="true"
                    />
                  </button>
                ))}
                {visible.map((plugin) => {
                  const matched = marketplace?.plugins.find(
                    (p) => p.id === plugin.manifest.id
                  )
                  const hasUpdate = Boolean(
                    matched &&
                    isPluginUpdateAvailable(
                      plugin.manifest.version,
                      matched.version
                    )
                  )
                  const desc =
                    plugin.manifest.description?.trim() ||
                    matched?.description?.trim()
                  return (
                    <button
                      type="button"
                      onClick={() =>
                        setSelected(plugin.manifest.id, plugin.manifest.name)
                      }
                      aria-label={plugin.manifest.name}
                      className={
                        variant === "settings"
                          ? "settings-row plugin-list-entry"
                          : "plugin-manager-row plugin-list-entry"
                      }
                      key={plugin.manifest.id}
                      data-plugin-id={plugin.manifest.id}
                    >
                      <div
                        className="plugin-row-icon-box"
                        style={getPluginIconBadgeStyle(
                          plugin.manifest.id,
                          plugin.manifest.name,
                          plugin.manifest.icon
                        )}
                      >
                        <PluginIcon
                          icon={plugin.manifest.icon}
                          name={plugin.manifest.name}
                          id={plugin.manifest.id}
                          className="plugin-manager-icon"
                        />
                      </div>
                      <div
                        className={
                          variant === "settings"
                            ? "settings-row-copy plugin-manager-copy"
                            : "plugin-manager-copy"
                        }
                      >
                        <div className="plugin-row-title-line">
                          <strong>{plugin.manifest.name}</strong>
                          {plugin.manifest.agent && (
                            <small>{contributions(plugin.manifest)}</small>
                          )}
                          <span className="plugin-row-id">
                            {plugin.manifest.id}
                          </span>
                        </div>
                        <div className="plugin-row-meta-line">
                          <span className="plugin-pill-version">
                            v{plugin.manifest.version}
                          </span>
                          {hasUpdate ? (
                            <span className="plugin-pill-status is-update">
                              {t("Update available")}
                            </span>
                          ) : null}
                          {plugin.developmentPath ? (
                            <span className="plugin-pill-status is-dev">
                              {t("Development")}
                            </span>
                          ) : null}
                          {plugin.manifest.theme ? (
                            <span className="plugin-pill-status">
                              {t("Theme")}
                            </span>
                          ) : null}
                          {plugin.unavailable ? (
                            <span className="plugin-pill-status is-disabled">
                              {t("Unavailable")}
                            </span>
                          ) : null}
                          {plugin.enabled ? (
                            <span className="plugin-pill-status is-enabled">
                              {t(
                                plugin.manifest.theme
                                  ? "Active theme"
                                  : "Enabled"
                              )}
                            </span>
                          ) : null}
                          {desc ? (
                            <span className="plugin-row-desc">{desc}</span>
                          ) : null}
                        </div>
                      </div>
                      <ChevronRight
                        className="plugin-row-chevron"
                        aria-hidden="true"
                      />
                    </button>
                  )
                })}
              </div>
            )}
          </>
        )}
      </section>
    </div>
  )
}

export function PluginFileActions({
  relativePath,
  selected,
  onSelect,
  initialChoices,
}: {
  relativePath: string
  selected: string
  onSelect(editor: string): void
  initialChoices?: PluginEditorChoice[]
}) {
  const { t } = useEidosLiteI18n()
  const [choices, setChoices] = useState<PluginEditorChoice[]>(
    initialChoices ?? []
  )
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (initialChoices) {
      setChoices(initialChoices)
    }
  }, [initialChoices])

  useEffect(() => {
    let active = true
    const refresh = () => {
      void window.eidosLite
        .pluginEditors(relativePath)
        .then((value) => {
          if (active) setChoices(value)
        })
        .catch((error) => {
          if (active) setError(String(error))
        })
    }
    if (!initialChoices) {
      refresh()
    }
    const unsubscribe = window.eidosLite.onPluginEvent?.(({ event }) => {
      if (event.observation === "host.catalog") refresh()
    })
    window.addEventListener("eidos-plugins-changed", refresh)
    return () => {
      active = false
      unsubscribe?.()
      window.removeEventListener("eidos-plugins-changed", refresh)
    }
  }, [relativePath, initialChoices])

  if (choices.length === 0) {
    return error ? <span role="alert">{error}</span> : null
  }

  const isBuiltinText =
    isMarkdownTextFile(relativePath) || /\.html?$/iu.test(relativePath)

  const items: {
    key: string
    label: string
    icon?: PluginEditorChoice["icon"]
  }[] = isBuiltinText
    ? choices
    : [{ key: "builtin", label: t("Built-in editor") }, ...choices]

  return (
    <>
      {items.map((choice) => (
        <button
          type="button"
          role="menuitemradio"
          aria-checked={selected === choice.key}
          key={choice.key}
          onClick={() => onSelect(choice.key)}
        >
          {choice.key === "builtin" ? (
            <Code2 aria-hidden="true" />
          ) : (
            <PluginIcon
              icon={choice.icon}
              id={choice.key}
              name={choice.label}
              className="space-context-menu-icon"
            />
          )}
          {choice.label}
        </button>
      ))}
      {error && <span role="alert">{error}</span>}
    </>
  )
}
