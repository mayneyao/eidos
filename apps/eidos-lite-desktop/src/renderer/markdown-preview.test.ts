import { renderSafeMarkdown } from "./markdown-preview"

describe("safe Markdown preview", () => {
  it("only makes relative file references available for workspace preview", () => {
    const html = renderSafeMarkdown(
      "[OK](./notes/a%20b.eidos) [other](https://example.org/x.md) [up](%2e%2e/private.md) [abs](/etc/x.md) [win](C:%5Ctemp%5Cx.md) ![img](local.png)",
      true,
      true
    )
    expect(html.match(/data-space-file=/g)).toHaveLength(1)
    expect(html).toContain('data-space-file="notes/a b.eidos"')
    expect(html).not.toMatch(/<(a|img)\b/)
  })
  it("keeps agent replies inert, including remote images", () => {
    const result = renderSafeMarkdown(
      "[link](https://example.org) ![image](https://example.org/image.png) <img src=x>",
      true
    )
    expect(result).not.toMatch(/<(img|a)\b/)
    expect(result).toContain("link")
  })
  it("renders GFM without allowing raw HTML or executable URLs", () => {
    const document = renderSafeMarkdown(
      [
        "# Release notes",
        "",
        "| Product | Downloads |",
        "| --- | ---: |",
        "| Lite | 42 |",
        "",
        "- [x] Preview Markdown",
        "",
        "[Safe](https://eidos.space) [Unsafe](javascript:alert(1))",
        "",
        "<script>window.compromised = true</script>",
      ].join("\n")
    )

    expect(document).toContain('<h1 id="release-notes">Release notes</h1>')
    expect(document).toContain("<table>")
    expect(document).toContain('type="checkbox"')
    expect(document).toContain('data-markdown-external="true"')
    expect(document).not.toContain("javascript:")
    expect(document).toContain("&lt;script&gt;")
    expect(document).not.toContain("<script>window.compromised")
  })

  it("only emits image sources that the renderer policy can load", () => {
    const document = renderSafeMarkdown(
      [
        "![Remote](https://eidos.space/image.png)",
        "![Insecure](http://example.com/image.png)",
        "![Local](./private.png)",
      ].join("\n")
    )

    expect(document).toContain('src="https://eidos.space/image.png"')
    expect(document).not.toContain('src="http:')
    expect(document).not.toContain('src="./private.png"')
  })
})
