import { Globe } from "lucide-react"
import type { BrowserExternalSourceKind } from "../shared/sidebar-browser"

const browserIcons = import.meta.glob<string>("./browser-icons/*.svg", {
  query: "?url",
  import: "default",
  eager: true,
})

export function browserLogoUrl(
  source: BrowserExternalSourceKind
): string | undefined {
  return browserIcons[`./browser-icons/${source}.svg`]
}

export function BrowserLogoIcon({
  source,
}: {
  source: BrowserExternalSourceKind
}) {
  const url = browserLogoUrl(source)
  if (!url) {
    return <Globe size={16} className="browser-logo-icon" aria-hidden="true" />
  }
  return (
    <img
      src={url}
      alt=""
      className="browser-logo-icon"
      data-browser-icon={source}
      width={18}
      height={18}
      aria-hidden="true"
      draggable={false}
    />
  )
}
