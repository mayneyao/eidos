// @vitest-environment jsdom
import { act } from "react"
import { createRoot } from "react-dom/client"
import { beforeEach, afterEach, expect, it, vi } from "vitest"
import { PublishPanel } from "./publish-panel"
import { usePublishAccount } from "./publish-account"

vi.mock("./publish-account", () => ({ usePublishAccount: vi.fn() }))
let container: HTMLDivElement
let root: ReturnType<typeof createRoot>
const publish = vi.fn()
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true)
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      disconnect() {}
    }
  )
  container = document.createElement("div")
  document.body.append(container)
  root = createRoot(container)
  publish.mockClear()
})
afterEach(() => {
  act(() => root.unmount())
  container.remove()
  vi.unstubAllGlobals()
})
function render(limit: number) {
  const slots = ["blog", "other"].map((name) => ({
    name,
    hostname: name + ".eidos.ink",
    releasing: false,
    generation: name,
  }))
  vi.mocked(usePublishAccount).mockReturnValue({
    refreshing: false,
    failed: false,
    refresh: vi.fn(),
    account: {
      siteLimit: limit,
      siteAddresses: slots,
      siteHostTemplate: "u-site-{name}-test.eidos.ink",
      state: "active",
      plan: "pro",
      privatePublications: true,
      removeBranding: true,
      maxStorageBytes: "100",
      usedStorageBytes: "0",
      activeSlugs: ["sites/other"],
      accountUrl: "",
      pricingUrl: "",
    },
  })
  act(() =>
    root.render(
      <PublishPanel
        entry={{
          kind: "directory",
          name: "dist",
          relativePath: "project/dist",
          size: 0,
          modifiedAtMs: 0,
        }}
        x={10}
        y={10}
        onPublish={publish}
        onClose={vi.fn()}
        onCollect={vi.fn()}
      />
    )
  )
}
function selectNew() {
  const select = container.querySelector("select")!
  act(() => {
    select.value = ""
    select.dispatchEvent(new Event("change", { bubbles: true }))
  })
}
const submit = () =>
  container.querySelector<HTMLButtonElement>("button[type=submit]")!
it("reuses a reserved address at full quota and excludes a different online site", () => {
  render(2)
  expect(
    Array.from(container.querySelectorAll("option"), (o) => o.value)
  ).toEqual(["blog", ""])
  expect(submit().textContent).toBe("Publish to blog.eidos.ink")
  act(() => submit().click())
  expect(publish).toHaveBeenCalledWith({
    slug: "sites/blog",
    accessMode: "unchanged",
    branding: "unchanged",
  })
  selectNew()
  expect(submit().disabled).toBe(true)
})
it("previews the new hostname and projected quota then submits its site slug", () => {
  render(5)
  selectNew()
  expect(container.querySelector("output")?.textContent).toBe(
    "https://u-site-project-test.eidos.ink/"
  )
  expect(container.querySelector("#site-quota")?.textContent).toContain(
    "2 → 3 / 5"
  )
  act(() => submit().click())
  expect(publish.mock.calls[0]?.[0].slug).toBe("sites/project")
})
