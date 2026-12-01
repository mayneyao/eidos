import { parse, serialize, type DefaultTreeAdapterMap } from "parse5"
import type { SourceBundleFile } from "./contracts"
import { StaticPreparationError } from "./static"

// Keep document layout and typography while limiting network-capable attributes
// to the two kinds of references collected by the native publisher.
const elements = new Set(
  "html head title style body main article section aside header footer nav address h1 h2 h3 h4 h5 h6 div span p pre code kbd samp var blockquote q cite em strong b i u s small mark sub sup br hr wbr ul ol li dl dt dd figure figcaption img a table caption colgroup col thead tbody tfoot th tr td details summary time abbr bdi bdo del ins".split(
    " "
  )
)
const attributes = new Set(
  "id class style title lang dir role alt width height colspan rowspan scope start reversed type open datetime loading decoding".split(
    " "
  )
)

const excluded = new Set(
  "script iframe object embed form template noscript base link".split(" ")
)

function attachmentPath(pathname: string): string | undefined {
  if (pathname.startsWith("/") || /%2f|%5c|\\/i.test(pathname)) return
  let decoded: string
  try {
    decoded = decodeURIComponent(pathname)
  } catch {
    return
  }
  const segments: string[] = []
  for (const part of decoded.split("/")) {
    if (!part || part === ".") continue
    if (part === "..") {
      if (!segments.pop()) return
    } else {
      segments.push(part)
    }
  }
  return segments.join("/")
}

export function renderPublishedHtml(
  source: string,
  files: SourceBundleFile[],
  assetUrl: (file: SourceBundleFile) => string
): string {
  const assets = new Map(
    files
      .filter((file) => file.role === "attachment")
      .map((file) => [file.path, file])
  )
  const used = new Set<string>()
  const document = parse(source)
  const pending: DefaultTreeAdapterMap["parentNode"][] = [document]
  while (pending.length) {
    const parent = pending.pop()!
    parent.childNodes = parent.childNodes.filter((node) => {
      if (!("tagName" in node)) return node.nodeName !== "#comment"
      if (
        node.namespaceURI !== "http://www.w3.org/1999/xhtml" ||
        excluded.has(node.tagName)
      )
        return false
      if (node.tagName === "meta") {
        return (
          node.attrs.every((a) =>
            ["charset", "name", "content"].includes(a.name)
          ) &&
          node.attrs.some(
            (a) =>
              a.name === "charset" ||
              (a.name === "name" && a.value.toLowerCase() === "viewport")
          )
        )
      }
      // Preserve the visible children of unrecognized layout containers.
      if (!elements.has(node.tagName)) node.tagName = node.nodeName = "div"
      node.attrs = node.attrs.filter((attr) => {
        if (attr.namespace) return false
        if (
          (node.tagName === "a" && attr.name === "href") ||
          (node.tagName === "img" && attr.name === "src")
        ) {
          const raw = attr.value.trim()
          if (!raw || raw.startsWith("#")) return true
          if (/^(?:[a-z][a-z0-9+.-]*:|\/\/)/i.test(raw)) {
            return node.tagName === "a"
              ? /^(?:https?:\/\/|mailto:)/i.test(raw)
              : /^data:image\/(?:png|gif|jpeg|webp|avif);base64,/i.test(raw)
          }
          const suffixStart = raw.search(/[?#]/)
          const pathname = suffixStart < 0 ? raw : raw.slice(0, suffixStart)
          const suffix = suffixStart < 0 ? "" : raw.slice(suffixStart)
          if (!pathname) return false
          const path = attachmentPath(pathname)
          const file = path === undefined ? undefined : assets.get(path)
          if (!file)
            throw new StaticPreparationError(
              "invalid_html_resource",
              "HTML references an undeclared local file"
            )
          used.add(file.path)
          attr.value = assetUrl(file) + suffix
          return true
        }
        return attributes.has(attr.name) || attr.name.startsWith("aria-")
      })
      pending.push(node)
      return true
    })
  }
  if (used.size !== assets.size)
    throw new StaticPreparationError(
      "invalid_html_resource",
      "HTML bundle contains unused attachments"
    )
  return serialize(document)
}
