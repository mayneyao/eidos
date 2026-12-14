import {
  marked,
  parser,
  Renderer,
  type MarkedOptions,
  type MarkedToken,
} from "marked"

declare module "marked" {
  export function parser(tokens: MarkedToken[], options?: MarkedOptions): string
}

function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;")
}

function titleAttribute(title: string | null): string {
  return title ? ` title="${escapeHtml(title)}"` : ""
}

function externalHref(href: string | null): string | null {
  if (!href) return null
  try {
    const url = new URL(href)
    return url.protocol === "https:" || url.protocol === "http:"
      ? url.href
      : null
  } catch {
    return null
  }
}

function imageSource(href: string | null): string | null {
  if (!href) return null
  const external = externalHref(href)
  if (external?.startsWith("https:")) return external
  return /^data:image\/(?:avif|gif|jpeg|png|webp);base64,[a-z\d+/=\s]+$/iu.test(
    href
  )
    ? href
    : null
}

// Only produce an inert button. File resolution stays in the host's Space boundary.
function previewPath(href: string) {
  try {
    const path = decodeURIComponent(href).replace(/^\.\//, "")
    if (
      /[\\:?#]/.test(path) ||
      Array.from(path).some((ch) => ch.charCodeAt(0) < 32) ||
      path.split("/").some((part) => !part || part === "." || part === "..")
    )
      return
    return /\.[\w-]{1,16}$/.test(path) ? path : undefined
  } catch {
    return
  }
}
export function renderSafeMarkdown(
  markdown: string | MarkedToken[],
  inert = false,
  workspaceLinks = false,
  webLinks = false
): string {
  const renderer = new Renderer()
  renderer.html = (html: string) => escapeHtml(html)
  renderer.link = (href: string | null, title: string | null, text: string) => {
    if (inert && workspaceLinks && href) {
      const path = previewPath(href)
      if (path)
        return `<button type="button" class="pi-session-reference" data-space-file="${escapeHtml(path)}" title="${escapeHtml(path)}">${text}</button>`
    }
    if (inert) {
      const url = webLinks && externalHref(href)
      return url
        ? `<button type="button" class="pi-session-reference" data-web-url="${escapeHtml(url)}" title="${escapeHtml(url)}">${text}</button>`
        : text
    }
    if (href?.startsWith("#")) {
      return `<a href="${escapeHtml(href)}"${titleAttribute(title)}>${text}</a>`
    }
    const external = externalHref(href)
    return external
      ? `<a href="${escapeHtml(external)}" data-markdown-external="true"${titleAttribute(title)}>${text}</a>`
      : text
  }
  renderer.image = (
    href: string | null,
    title: string | null,
    text: string
  ) => {
    const source = inert ? null : imageSource(href)
    return source
      ? `<img src="${escapeHtml(source)}" alt="${escapeHtml(text)}" loading="lazy" referrerpolicy="no-referrer"${titleAttribute(title)}>`
      : escapeHtml(text)
  }

  const options = {
    gfm: true,
    headerIds: !inert,
    mangle: false,
    renderer,
  }
  return typeof markdown === "string"
    ? marked.parse(markdown, options)
    : parser(markdown, options)
}
