// @vitest-environment jsdom
import { act } from "react"
import { createRoot } from "react-dom/client"
import { beforeEach, afterEach, expect, it, vi } from "vitest"
import { PublishPanel } from "./publish-panel"
import { PublishSourceChooser } from "./publish-site-empty"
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
it("keeps a dist folder without an index out of the publish panel", async () => {
  const dist = {
    name: "dist",
    relativePath: "dist",
    kind: "directory" as const,
    size: 0,
    modifiedAtMs: 0,
  }
  const choose = vi.fn()
  const loadSpaceDirectory = vi
    .fn()
    .mockResolvedValue({ entries: [{ ...dist, children: [] }] })
  vi.stubGlobal("eidosLite", { loadSpaceDirectory })
  await act(() =>
    root.render(
      <PublishSourceChooser
        picker={{ root: [dist], choose, disabled: false }}
      />
    )
  )
  const click = (name: string) =>
    act(async () => {
      Array.from(container.querySelectorAll("button"))
        .find((el) => el.textContent === name)!
        .click()
    })
  await click("Publish…")
  await click("dist/")
  expect(container.textContent).not.toContain("Publish this folder")
  expect(choose).not.toHaveBeenCalled()
  await click("← dist")
  loadSpaceDirectory.mockResolvedValue({
    entries: [
      {
        ...dist,
        children: [
          { name: "index.html", relativePath: "dist/index.html", kind: "file" },
        ],
      },
    ],
  })
  await click("dist/")
  await click("index.html")
  expect(choose).toHaveBeenCalledWith(
    expect.objectContaining({ relativePath: "dist/index.html" }),
    expect.anything()
  )
  await click("Publish this folder")
  expect(choose).toHaveBeenCalledWith(
    expect.objectContaining({ relativePath: "dist" }),
    expect.anything()
  )
})
function render(
  limit: number,
  plan: "free" | "pro" = "pro",
  initialSiteName?: string
) {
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
      plan,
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
        initialSiteName={initialSiteName}
        entry={{
          kind: "directory",
          name: "dist",
          relativePath: "project/dist",
          childrenLoaded: true,
          children: [
            {
              name: "index.html",
              relativePath: "project/dist/index.html",
              kind: "file",
              size: 10,
              modifiedAtMs: 0,
            },
          ],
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
const submit = () =>
  container.querySelector<HTMLButtonElement>("button[type=submit]")!
it("assigns a stable automatic address before first publication on Free", () => {
  render(0, "free")
  expect(submit().disabled).toBe(false)
  expect(container.querySelector("select,input")).toBeNull()
  const preview = container.querySelector("output")!.textContent
  act(() => submit().click())
  const slug = publish.mock.calls[0]![0].slug
  expect(slug).toMatch(/^sites\/[a-f0-9]{24}$/)
  expect(preview).toContain(slug.slice(6))
})
it("updates the same site even at the named-address limit", () => {
  render(0, "pro", "existing")
  act(() => submit().click())
  expect(publish.mock.calls[0]![0].slug).toBe("sites/existing")
})
