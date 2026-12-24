import {
  createContext,
  useContext,
  useLayoutEffect,
  type MutableRefObject,
} from "react"
import type { EidosFileRow } from "@eidos.space/eidos-file"

type DraftDefaults = () => EidosFileRow

/** A mounted view supplies the defaults for the host's floating New button. */
export const MobileDraftContext = createContext<{
  defaults: MutableRefObject<DraftDefaults | null>
  open: (values: EidosFileRow) => void
} | null>(null)

export function useMobileDraftDefaults(resolve: DraftDefaults) {
  const host = useContext(MobileDraftContext)
  useLayoutEffect(() => {
    if (!host) return
    host.defaults.current = resolve
    return () => {
      if (host.defaults.current === resolve) host.defaults.current = null
    }
  }, [host, resolve])
  return host
}
