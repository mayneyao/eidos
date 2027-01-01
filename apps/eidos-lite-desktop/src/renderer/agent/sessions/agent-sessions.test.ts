import { readFileSync } from "node:fs"

import { describe, expect, it } from "vitest"

const styles = readFileSync(
  new URL("./agent-sessions.css", import.meta.url),
  "utf8"
)

function rule(selector: string): string {
  const start = styles.indexOf(`${selector} {`)
  if (start < 0) return ""
  return styles.slice(start, styles.indexOf("}", start) + 1)
}

function lastRule(selector: string): string {
  const start = styles.lastIndexOf(`${selector} {`)
  if (start < 0) return ""
  return styles.slice(start, styles.indexOf("}", start) + 1)
}

describe("agent session styles", () => {
  it("reuses the global Lite scrollbar instead of overriding it locally", () => {
    const scroll = rule(".pi-session-scroll")
    expect(scroll).toContain("overflow: auto")
    expect(scroll).not.toContain("scrollbar-width")
    expect(scroll).not.toContain("scrollbar-color")
    expect(styles).not.toContain(".pi-session-scroll::-webkit-scrollbar")
  })

  it("uses regular weight for the New session and Skills buttons", () => {
    // .pi-new is declared three times; the last one owns the weight.
    expect(lastRule(".pi-sessions .pi-new")).toContain("font-weight: 400")
    // The grouped section headers keep their own hierarchy.
    expect(rule(".pi-session-scroll .pi-session-section")).toContain(
      "font-weight: 500"
    )
  })

  it("uses medium weight for both session title forms", () => {
    expect(rule(".pi-main > header > strong")).toContain("font-weight: 500")
    const clickable = rule(".pi-main > header .pi-session-title strong")
    expect(clickable).toContain("font-weight: 500")
    // Title size stays as specified; only the weight changes.
    expect(clickable).toContain("font-size: 0.9375rem")
    expect(clickable).not.toContain("font-weight: 620")
  })
})
