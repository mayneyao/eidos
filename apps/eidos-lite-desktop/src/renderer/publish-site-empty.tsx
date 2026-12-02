import { useState } from "react"
import { useEidosLiteI18n } from "./i18n"

export function PublishEmptyGuide({ sites }: { sites: boolean }) {
  const { t, locale } = useEidosLiteI18n()
  const [error, setError] = useState("")
  return (
    <div className="publish-empty">
      <p>
        {sites
          ? t(
              "To publish a site, right-click the folder containing index.html in the file tree."
            )
          : t(
              "Right-click a file or site folder in the file tree to publish it."
            )}
      </p>
      <button
        onClick={() =>
          void window.eidosLite
            .openExternalUrl(
              `https://docs.eidos.space${locale.startsWith("zh") ? "/zh-cn" : ""}/user-guide/publishing/${sites ? "#publish-site" : ""}`
            )
            .catch((cause) => setError(String(cause)))
        }
      >
        {t("Publishing guide")}
      </button>
      {error && <p role="alert">{error}</p>}
    </div>
  )
}
