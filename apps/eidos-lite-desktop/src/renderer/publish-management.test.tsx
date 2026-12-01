// @vitest-environment jsdom
import { act } from "react"
import { createRoot } from "react-dom/client"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import type { PublishManagementData } from "../shared/contracts"
import { PublishManagement } from "./publish-management"
import { publishCacheKey, storePublishCache } from "./publish-management-cache"

const origin = "https://publish.example.test"
const data: PublishManagementData = {
  accountId: "alice",
  plan: "pro",
  limit: 5,
  fileHost: "files.example.test",
  addresses: [],
  storage: { usedBytes: "1024", maxBytes: "4096" },
  trash: { totalBytes: 0, items: [] },
  publications: [
    {
      publicationId: "id",
      slug: "cached-page",
      kind: "file",
      online: true,
      version: "v",
      publishedAt: null,
      url: "https://files.example.test/cached-page",
    },
  ],
}
const manage = vi.fn()
let container: HTMLDivElement
let root: ReturnType<typeof createRoot>
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true)
  container = document.createElement("div")
  document.body.append(container)
  root = createRoot(container)
  vi.stubGlobal("eidosLite", { managePublish: manage })
  manage.mockReset()
  localStorage.clear()
  storePublishCache(publishCacheKey(origin, "alice"), {
    at: Date.now() - 86400000,
    data,
  })
})
afterEach(() => {
  act(() => root.unmount())
  container.remove()
  vi.unstubAllGlobals()
})
const render = (accountId: string, service = origin) =>
  act(() =>
    root.render(
      <PublishManagement
        key={service + accountId}
        accountId={accountId}
        origin={service}
        bindings={[]}
        onUpdate={() => {}}
      />
    )
  )
it("renders local usage and publications before the request settles and keeps them offline", async () => {
  let reject!: (reason: Error) => void
  manage.mockReturnValue(
    new Promise((_, r) => {
      reject = r
    })
  )
  await render("alice")
  expect(container.innerText ?? container.textContent).toContain("cached-page")
  expect(
    container
      .querySelector('[role="meter"][aria-label="Storage"]')
      ?.getAttribute("aria-valuenow")
  ).toBe("1024")
  expect(container.textContent).not.toContain("Loading")
  await act(async () => reject(new Error("Network offline")))
  expect(container.textContent).toContain("cached-page")
  expect(container.textContent).toContain("Network offline")
})
it("isolates account and environment snapshots", async () => {
  manage.mockReturnValue(new Promise(() => {}))
  await render("bob")
  expect(container.textContent).not.toContain("cached-page")
  await render("alice", "https://another.example.test")
  expect(container.textContent).not.toContain("cached-page")
})
it("reopens fresh local data without another list request", async () => {
  storePublishCache(publishCacheKey(origin, "alice"), { at: Date.now(), data })
  await render("alice")
  expect(container.textContent).toContain("cached-page")
  expect(manage).not.toHaveBeenCalled()
})
it("confirms within the selected publication and keeps focus when dismissed", async () => {
  storePublishCache(publishCacheKey(origin, "alice"), { at: Date.now(), data })
  manage.mockResolvedValue(data)
  await render("alice")
  const row = container.querySelector("article")!
  const trigger = row.querySelector<HTMLButtonElement>("[data-action-trigger]")!
  trigger.focus()
  await act(() => trigger.click())
  expect(row.querySelector(".publish-action-prompt")?.textContent).toBe(
    "Move to Trash?"
  )
  expect(trigger.textContent).toBe("Cancel")
  await act(() => {
    trigger.dispatchEvent(
      new KeyboardEvent("keydown", { key: "Escape", bubbles: true })
    )
  })
  expect(document.activeElement).toBe(trigger)
  expect(row.querySelector(".publish-action-accept")).toBeNull()
  expect(manage).not.toHaveBeenCalled()
  await act(() => trigger.click())
  await act(async () =>
    row.querySelector<HTMLButtonElement>(".publish-action-accept")!.click()
  )
  expect(manage).toHaveBeenCalledExactlyOnceWith({
    action: "unpublish",
    slug: "cached-page",
    version: "v",
  })
})
it("filters cached rows and preserves a separate query for each tab", async () => {
  storePublishCache(publishCacheKey(origin, "alice"), { at: Date.now(), data })
  await render("alice")
  const input = container.querySelector<HTMLInputElement>(
    'input[type="search"]'
  )!
  const type = async (value: string) =>
    act(() => {
      Object.getOwnPropertyDescriptor(
        HTMLInputElement.prototype,
        "value"
      )!.set!.call(input, value)
      input.dispatchEvent(new Event("input", { bubbles: true }))
    })
  await type("CACHED")
  expect(container.querySelectorAll("article")).toHaveLength(1)
  await type("missing")
  expect(container.textContent).toContain("No matches")
  const tabs = container.querySelectorAll<HTMLButtonElement>("nav button")
  await act(() => tabs[1]!.click())
  expect(input.value).toBe("")
  await type("FILES.EXAMPLE")
  expect(container.textContent).toContain("files.example.test")
  await act(() => tabs[0]!.click())
  expect(input.value).toBe("missing")
  expect(manage).not.toHaveBeenCalled()
})
it("combines publication type and search using the cached publication kind", async () => {
  const file = data.publications[0]!
  storePublishCache(publishCacheKey(origin, "alice"), {
    at: Date.now(),
    data: {
      ...data,
      publications: [
        { ...file, format: "form" },
        {
          ...file,
          publicationId: "site1",
          slug: "my-blog",
          kind: "site",
          url: "https://my-blog.example.test/",
        },
      ],
    },
  })
  await render("alice")
  const filters = container.querySelectorAll<HTMLButtonElement>(
    ".publish-kind-filter button"
  )
  const rows = () =>
    Array.from(
      container.querySelectorAll("article strong"),
      (row) => row.textContent
    )
  expect(rows()).toEqual(["cached-page", "my-blog"])
  await act(() => filters[1]!.click())
  expect(rows()).toEqual(["my-blog"])
  const input = container.querySelector<HTMLInputElement>(
    'input[type="search"]'
  )!
  await act(() => {
    Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      "value"
    )!.set!.call(input, "cached")
    input.dispatchEvent(new Event("input", { bubbles: true }))
  })
  expect(container.textContent).toContain("No matches")
  await act(() => filters[2]!.click())
  expect(rows()).toEqual(["cached-page"])
  const select = container.querySelector<HTMLSelectElement>(
    ".publish-format-filter select"
  )!
  for (const format of ["download", "form"]) {
    await act(() => {
      select.value = format
      select.dispatchEvent(new Event("change", { bubbles: true }))
    })
    expect(rows()).toEqual(format === "form" ? ["cached-page"] : [])
  }
  expect(container.querySelector("article small")?.textContent).toContain(
    "Form"
  )
  expect(manage).not.toHaveBeenCalled()
})
