import { expect, it } from "vitest"
import { browserUrl, sourcePage } from "./sidebar-browser"
import { splitReferences, withReferences } from "./agent/agent-references"
it("recognizes address bar entries without accepting internal protocols or credentials", () => {
  expect(browserUrl("eidos.space/docs", true)).toBe("https://eidos.space/docs")
  expect(browserUrl("localhost:5173", true)).toBe("http://localhost:5173/")
  expect(browserUrl("eidos.space")).toBeUndefined()
  for (const value of [
    "file:///tmp/test",
    "eidos-space-document://site/page",
    "javascript:alert(1)",
    "data:text/html,abc",
    "https://alice:pw@site.test",
    "http://example.test\n/foo",
    "/absolute",
    "my notes",
  ])
    expect(browserUrl(value, true)).toBeUndefined()
})
it("round trips a selected quote without URL tokens and rejects unsafe saved sources", () => {
  const web = sourcePage({
    url: "https://docs.test/a?q=secret#token",
    title: "Docs",
  })
  const item = { chatQuote: "摘录", web }
  const text = withReferences("Explain", [item])
  expect(text).not.toContain("secret")
  expect(web.url).toBe("https://docs.test/a")
  expect(splitReferences(text).refs).toEqual([item])
  expect(
    splitReferences(
      withReferences("Explain", [
        { chatQuote: "bad", web: { url: "file:///etc", title: "bad" } },
      ])
    ).refs
  ).toEqual([])
})
