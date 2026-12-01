// This sandboxed guest preload exposes no API to the site.
const { ipcRenderer } = require("electron")
window.addEventListener(
  "click",
  (event) => {
    if (!event.isTrusted || event.button !== 0) return
    const link = event
      .composedPath()
      .find((node) => node instanceof HTMLAnchorElement)
    if (!link) return
    if (
      link.protocol === location.protocol &&
      link.host === location.host &&
      link.target === "_blank"
    ) {
      event.preventDefault()
      location.assign(link.href)
      return
    }
    if (!["https:", "http:"].includes(link.protocol)) return
    event.preventDefault()
    ipcRenderer.send("eidos-site:external-link", link.href)
  },
  true
)
