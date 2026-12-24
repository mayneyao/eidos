import { useContext, useMemo, type ReactNode } from "react"
import { EidosFileUIContext } from "@eidos.space/eidos-file-ui/eidos-file-ui-context"
import type {
  EidosFileUIHost,
  EidosFileUIThemeName,
} from "@eidos.space/eidos-file-ui/context"
import { translateEidosFileUI } from "@eidos.space/eidos-file-ui/i18n"
import type { FileEntry } from "@eidos.space/eidos-file"

/**
 * Lean host provider for the standalone entry. The full shared provider
 * lives in the database chunk; this one only forwards the host-scoped
 * capabilities the mobile shells pass (theme/locale/interaction, assets,
 * URL activation) and otherwise inherits the parent context. Database
 * screens wrap their content in the full provider for calendar fields.
 */
export function EidosFileUIProvider({
  children,
  themeName,
  locale,
  interactionMode,
  activateUrl,
  assetSession,
  capturePhoto,
  assetPresenter,
  contentImageBaseUrl,
}: {
  children: ReactNode
  themeName?: EidosFileUIThemeName
  locale?: EidosFileUIHost["locale"]
  interactionMode?: EidosFileUIHost["interactionMode"]
  activateUrl?: EidosFileUIHost["activateUrl"]
  assetSession?: EidosFileUIHost["assetSession"]
  capturePhoto?: () => Promise<FileEntry[]>
  assetPresenter?: EidosFileUIHost["assetPresenter"]
  contentImageBaseUrl?: string
}) {
  const parent = useContext(EidosFileUIContext)
  const resolvedLocale = locale ?? parent.locale
  const value = useMemo<EidosFileUIHost>(
    () => ({
      ...parent,
      interactionMode: interactionMode ?? parent.interactionMode,
      themeName: themeName ?? parent.themeName,
      locale: resolvedLocale,
      weekStartsOnMonday: parent.weekStartsOnMonday ?? true,
      translate:
        locale !== undefined
          ? (message, values) =>
              translateEidosFileUI(resolvedLocale, message, values)
          : parent.translate,
      ...((activateUrl ?? parent.activateUrl)
        ? { activateUrl: activateUrl ?? parent.activateUrl }
        : {}),
      ...((capturePhoto ?? parent.capturePhoto)
        ? { capturePhoto: capturePhoto ?? parent.capturePhoto }
        : {}),
      ...((assetSession ?? parent.assetSession)
        ? { assetSession: assetSession ?? parent.assetSession }
        : {}),
      ...((assetPresenter ?? parent.assetPresenter)
        ? { assetPresenter: assetPresenter ?? parent.assetPresenter }
        : {}),
      ...((contentImageBaseUrl ?? parent.contentImageBaseUrl)
        ? {
            contentImageBaseUrl:
              contentImageBaseUrl ?? parent.contentImageBaseUrl,
          }
        : {}),
    }),
    [
      parent,
      interactionMode,
      themeName,
      locale,
      resolvedLocale,
      activateUrl,
      capturePhoto,
      assetSession,
      assetPresenter,
      contentImageBaseUrl,
    ]
  )
  return (
    <EidosFileUIContext.Provider value={value}>
      {children}
    </EidosFileUIContext.Provider>
  )
}
