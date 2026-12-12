// @vitest-environment jsdom

import { act, createElement, useRef } from "react"
import { createRoot } from "react-dom/client"
import {
  resolveEidosFileGridTheme,
  useEidosFileGridThemeForElement,
} from "./theme-internal"

describe("Eidos File Grid theme adapter", () => {
  it("keeps fallback colors compatible with Glide Canvas", () => {
    const lightTheme = resolveEidosFileGridTheme("light", null)
    const darkTheme = resolveEidosFileGridTheme("dark", null)

    expect(lightTheme.bgCell).toBe("rgb(246, 249, 253)")
    expect(darkTheme.bgCell).toBe("rgb(20, 25, 31)")
    expect(Object.values(lightTheme).join(" ")).not.toContain("oklch(")
    expect(Object.values(darkTheme).join(" ")).not.toContain("oklch(")
  })

  it("uses the editor root font for Canvas text", () => {
    const root = document.createElement("section")
    root.dataset.eidosFileRoot = ""
    root.style.fontFamily = '"Eidos Maple Mono", sans-serif'
    document.body.append(root)

    expect(resolveEidosFileGridTheme("light", root).fontFamily).toBe(
      '"Eidos Maple Mono", sans-serif'
    )

    root.remove()
  })

  it("updates the Canvas font when a theme stylesheet is installed or removed", async () => {
    const host = document.createElement("section")
    host.dataset.eidosFileRoot = ""
    document.body.append(host)
    const baseline = document.createElement("style")
    baseline.textContent =
      '[data-eidos-file-root] { font-family: "Default Font", sans-serif; }'
    document.head.append(baseline)
    const root = createRoot(host)

    function Probe() {
      const ref = useRef<HTMLDivElement>(null)
      const theme = useEidosFileGridThemeForElement("light", ref)
      return createElement("div", { ref, "data-font": theme.fontFamily })
    }

    try {
      await act(async () => root.render(createElement(Probe)))
      expect(host.firstElementChild?.getAttribute("data-font")).toBe(
        '"Default Font", sans-serif'
      )

      const stylesheet = document.createElement("style")
      stylesheet.textContent =
        '[data-eidos-file-root] { font-family: "Eidos Maple Mono", sans-serif; }'
      await act(async () => {
        document.head.append(stylesheet)
      })
      expect(host.firstElementChild?.getAttribute("data-font")).toBe(
        '"Eidos Maple Mono", sans-serif'
      )

      await act(async () => stylesheet.remove())
      expect(host.firstElementChild?.getAttribute("data-font")).toBe(
        '"Default Font", sans-serif'
      )
    } finally {
      await act(async () => root.unmount())
      baseline.remove()
      host.remove()
    }
  })

  it("resolves Canvas colors from the active Eidos File theme root", () => {
    const root = document.createElement("section")
    root.dataset.eidosFileRoot = ""
    root.style.setProperty("--background", "rgb(250, 251, 252)")
    root.style.setProperty("--foreground", "rgb(25, 30, 35)")
    root.style.setProperty("--muted", "rgb(238, 242, 244)")
    root.style.setProperty("--muted-foreground", "rgb(92, 101, 108)")
    root.style.setProperty("--accent", "rgb(215, 240, 244)")
    root.style.setProperty("--border", "rgb(210, 216, 220)")
    root.style.setProperty("--primary", "rgb(12, 132, 150)")
    root.style.setProperty("--primary-foreground", "rgb(250, 253, 254)")
    document.body.append(root)

    const theme = resolveEidosFileGridTheme("light", root)

    expect(theme.bgCell).toBe("rgb(250, 251, 252)")
    expect(theme.textDark).toBe("rgb(25, 30, 35)")
    expect(theme.bgHeaderHovered).toBe("rgb(238, 242, 244)")
    root.style.setProperty("--editor-hover", "rgb(236, 237, 238)")
    const themed = resolveEidosFileGridTheme("light", root)
    expect(themed.bgHeaderHovered).toBe("rgb(236, 237, 238)")
    expect(themed.bgHeaderHasFocus).toBe(theme.bgHeaderHasFocus)
    expect(themed.bgCellMedium).toBe(theme.bgCellMedium)
    expect(theme.borderColor).toBe("rgb(210, 216, 220)")
    expect(theme.accentColor).toBe("rgb(12, 132, 150)")
    expect(theme.accentLight).toBe("rgb(215, 240, 244)")
    expect(theme.bgHeaderHasFocus).toBe("rgb(215, 240, 244)")
    expect(theme.bgSearchResult).toBe("rgb(215, 240, 244)")

    root.remove()
  })

  it("resolves host variable chains before passing colors to Canvas", () => {
    const colorPixels = new Map<string, readonly [number, number, number]>([
      ["oklch(1 0 0)", [255, 255, 255]],
      ["oklch(0.2 0.012 230)", [18, 24, 27]],
      ["oklch(0.5 0.105 210)", [0, 126, 145]],
      ["oklch(0.17 0.012 230)", [12, 18, 21]],
      ["oklch(0.92 0.008 220)", [226, 231, 232]],
      ["oklch(0.74 0.095 205)", [63, 194, 211]],
    ])
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(
      () => {
        let fillStyle = "#000000"
        return {
          clearRect: vi.fn(),
          fillRect: vi.fn(),
          get fillStyle() {
            return fillStyle
          },
          set fillStyle(value: string | CanvasGradient | CanvasPattern) {
            fillStyle = String(value)
          },
          getImageData: () => ({
            data: new Uint8ClampedArray([
              ...(colorPixels.get(fillStyle) ?? [0, 0, 0]),
              255,
            ]),
          }),
        } as unknown as CanvasRenderingContext2D
      }
    )
    const root = document.createElement("section")
    root.dataset.eidosFileRoot = ""
    root.style.setProperty(
      "--theme-surface",
      "light-dark(oklch(1 0 0), oklch(0.17 0.012 230))"
    )
    root.style.setProperty(
      "--theme-ink",
      "light-dark(oklch(0.2 0.012 230), oklch(0.92 0.008 220))"
    )
    root.style.setProperty(
      "--theme-accent",
      "light-dark(oklch(0.5 0.105 210), oklch(0.74 0.095 205))"
    )
    root.style.setProperty("--canvas", "var(--theme-surface)")
    root.style.setProperty("--ink", "var(--theme-ink)")
    root.style.setProperty("--primary-action", "var(--theme-accent)")
    root.style.setProperty("--background", "var(--canvas)")
    root.style.setProperty("--foreground", "var(--ink)")
    root.style.setProperty("--muted", "var(--canvas)")
    root.style.setProperty("--muted-foreground", "var(--ink)")
    root.style.setProperty("--accent", "var(--theme-accent)")
    root.style.setProperty("--border", "var(--ink)")
    root.style.setProperty("--primary", "var(--primary-action)")
    root.style.setProperty("--primary-foreground", "var(--canvas)")
    document.body.append(root)

    const lightTheme = resolveEidosFileGridTheme("light", root)
    const darkTheme = resolveEidosFileGridTheme("dark", root)

    expect(lightTheme.bgCell).toBe("rgb(255, 255, 255)")
    expect(lightTheme.textDark).toBe("rgb(18, 24, 27)")
    expect(lightTheme.accentColor).toBe("rgb(0, 126, 145)")
    expect(darkTheme.bgCell).toBe("rgb(12, 18, 21)")
    expect(darkTheme.textDark).toBe("rgb(226, 231, 232)")
    expect(darkTheme.accentColor).toBe("rgb(63, 194, 211)")
    expect(Object.values(lightTheme).join(" ")).not.toContain("var(")
    expect(Object.values(darkTheme).join(" ")).not.toContain("var(")

    root.remove()
  })
})
