// @vitest-environment jsdom
import { act, useState, type ComponentProps } from "react"
import { createRoot } from "react-dom/client"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import type {
  EidosPublicationBinding,
  PublishManagementData,
} from "../shared/contracts"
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
const button = (query: string, label: string) =>
  Array.from(container.querySelectorAll<HTMLButtonElement>(query)).find(
    (el) => el.textContent === label
  )!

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
const collect = vi.fn()
const openResponses = vi.fn()
function TestPage(
  props: Omit<ComponentProps<typeof PublishManagement>, "siteId" | "setSiteId">
) {
  const [siteId, setSiteId] = useState<string | null>(null)
  return <PublishManagement {...props} siteId={siteId} setSiteId={setSiteId} />
}
const render = (
  accountId: string,
  service = origin,
  bindings: EidosPublicationBinding[] = []
) =>
  act(() =>
    root.render(
      <TestPage
        key={service + accountId}
        accountId={accountId}
        origin={service}
        bindings={bindings}
        onCollect={collect}
        onOpenResponses={openResponses}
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
  manage.mockResolvedValueOnce(data)
  await act(async () => button(".publish-tools button", "Retry").click())
  expect(container.textContent).not.toContain("Network offline")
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
it("opens and copies the file's exact public URL", async () => {
  const openExternalUrl = vi.fn().mockResolvedValue(undefined)
  const writeClipboardText = vi.fn().mockResolvedValue(undefined)
  vi.stubGlobal("eidosLite", {
    managePublish: manage,
    openExternalUrl,
    writeClipboardText,
  })
  storePublishCache(publishCacheKey(origin, "alice"), { at: Date.now(), data })
  await render("alice")
  await act(() =>
    container.querySelector<HTMLButtonElement>(".publish-open button")!.click()
  )
  await act(async () => {
    button("article button", "Copy link").click()
  })
  expect(openExternalUrl).toHaveBeenCalledExactlyOnceWith(
    data.publications[0]!.url
  )
  expect(writeClipboardText).toHaveBeenCalledExactlyOnceWith(
    data.publications[0]!.url
  )
  expect(
    container.querySelector('.publish-banner[role="status"]')?.textContent
  ).toBe("Copied to clipboard")
})
it("confirms within the selected publication and keeps focus when dismissed", async () => {
  storePublishCache(publishCacheKey(origin, "alice"), { at: Date.now(), data })
  manage.mockResolvedValue(data)
  await render("alice")
  const row = container.querySelector("article")!
  const openConfirm = () =>
    row.querySelector<HTMLButtonElement>(".publish-unpublish-option")!.click()
  await act(openConfirm)
  const trigger = row.querySelector<HTMLButtonElement>("[data-action-trigger]")!
  expect(row.querySelector(".publish-action-prompt")?.textContent).toBe(
    "Move to Trash?"
  )
  expect(trigger.textContent).toBe("Cancel")
  await act(() => {
    trigger.dispatchEvent(
      new KeyboardEvent("keydown", { key: "Escape", bubbles: true })
    )
  })
  expect(document.activeElement).toBe(
    row.querySelector(".publish-overflow-trigger")
  )
  expect(row.querySelector(".publish-action-accept")).toBeNull()
  expect(manage).not.toHaveBeenCalled()
  await act(openConfirm)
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
  await act(() => button(".publish-tools button", "Trash").click())
  expect(input.value).toBe("")
  await type("FILES.EXAMPLE")
  expect(container.textContent).toContain("No matches")
  await act(() => button("h1 button", "Publish").click())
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
        { ...file, format: "markdown" },
        {
          ...file,
          publicationId: "form1",
          slug: "survey",
          url: "https://files.example.test/survey",
          format: "form",
        },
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
  expect(rows()).toEqual(["cached-page", "survey", "my-blog"])
  await act(() => filters[3]!.click())
  expect(rows()).toEqual(["survey"])
  expect(container.textContent).toContain("Open the Space linked to this form")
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
  for (const format of ["download", "markdown"]) {
    await act(() => {
      select.value = format
      select.dispatchEvent(new Event("change", { bubbles: true }))
    })
    expect(rows()).toEqual(format === "markdown" ? ["cached-page"] : [])
  }
  expect(container.querySelector("article small")?.textContent).toContain(
    "Markdown"
  )
  expect(manage).not.toHaveBeenCalled()
})
it("collects a bound form into its local source and reports the result in the same row", async () => {
  const pub = { ...data.publications[0]!, format: "form" as const }
  storePublishCache(publishCacheKey(origin, "alice"), {
    at: Date.now(),
    data: { ...data, publications: [pub] },
  })
  const binding: EidosPublicationBinding = {
    publicationId: pub.publicationId,
    slug: pub.slug,
    url: pub.url,
    currentVersionId: "v",
    accountId: "alice",
    serviceOrigin: origin,
    spaceId: "space",
    bindingId: "b",
    relativePath: "survey.eidos",
    sourceKind: "form",
    driverId: "org.eidos.driver.form",
    formViewId: "survey",
    accessMode: "public",
    showBranding: true,
    formPolicy: null,
    sourceSha256: "",
    fingerprintSpec: null,
    publishFingerprint: null,
    contentStatus: "current",
    publishedAt: "",
    updatedAt: "",
    collector: null,
  }
  await render("alice", origin, [binding])
  collect.mockResolvedValueOnce({
    ok: true,
    result: { importedSubmissions: 2 },
  })
  const button = Array.from(container.querySelectorAll("article button")).find(
    (el) => el.textContent === "Collect now"
  ) as HTMLButtonElement
  await act(async () => button.click())
  expect(collect).toHaveBeenCalledExactlyOnceWith(binding)
  const openButton = Array.from(
    container.querySelectorAll<HTMLButtonElement>("article button")
  ).find((el) => el.textContent === "Open response table")!
  await act(() => openButton.click())
  expect(openResponses).toHaveBeenCalledExactlyOnceWith(binding)
  expect(container.querySelector('article [role="status"]')?.textContent).toBe(
    "2 responses collected"
  )
})
it("offers claims on a published site and scopes address management to that site", async () => {
  const slug = "sites/demo"
  const site = { ...data.publications[0]!, kind: "site" as const, slug }
  const addresses = [
    {
      name: "demo",
      slug,
      generated: true,
      primary: true,
      hostname: "u-site-demo.example.test",
      generation: "gen1",
      releasing: false,
    },
    {
      name: "notes",
      slug,
      generated: false,
      primary: false,
      hostname: "notes.example.test",
      generation: "gen2",
      releasing: false,
    },
  ]
  const snapshot = { ...data, addresses, publications: [site] }
  storePublishCache(publishCacheKey(origin, "alice"), {
    at: Date.now(),
    data: snapshot,
  })
  manage.mockResolvedValue(snapshot)
  await render("alice")
  expect(
    container.querySelector(".publish-toolbar")?.textContent
  ).not.toContain("Site addresses")
  await act(() => button("article button", "demo").click())
  await act(() =>
    button(".publish-site-detail button", "Claim subdomain").click()
  )
  const input = container.querySelector<HTMLInputElement>(
    ".publish-claim-form input"
  )!
  await act(() => {
    Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      "value"
    )!.set!.call(input, "my-notes")
    input.dispatchEvent(new Event("input", { bubbles: true }))
  })
  await act(async () =>
    button("form button", "Claim and set as primary").click()
  )
  expect(manage).toHaveBeenCalledWith({
    action: "claim",
    slug,
    name: "my-notes",
  })
  expect(container.querySelector("input[type=search]")).toBeNull()
  expect(container.querySelectorAll("article")).toHaveLength(2)
  expect(container.querySelector("article")?.textContent).not.toContain(
    "Release address"
  )
  await act(async () => button("article button", "Set as primary").click())
  expect(manage).toHaveBeenCalledWith({
    action: "primary",
    slug,
    name: "notes",
    generation: "gen2",
    generated: false,
  })
  await act(() =>
    container.querySelector<HTMLButtonElement>(".publish-back")!.click()
  )
  expect(container.querySelector(".publish-site-title")?.textContent).toBe(
    "demo"
  )
})
it("clears search and active filters from the search field and empty state", async () => {
  storePublishCache(publishCacheKey(origin, "alice"), { at: Date.now(), data })
  await render("alice")
  const input = container.querySelector<HTMLInputElement>(
    'input[type="search"]'
  )!
  await act(() => {
    Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      "value"
    )!.set!.call(input, "missing")
    input.dispatchEvent(new Event("input", { bubbles: true }))
  })
  expect(container.textContent).toContain("No matches")
  await act(() => button(".publish-empty button", "Clear filters").click())
  expect(input.value).toBe("")
  expect(container.querySelectorAll("article")).toHaveLength(1)
  await act(() => {
    Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      "value"
    )!.set!.call(input, "cached")
    input.dispatchEvent(new Event("input", { bubbles: true }))
  })
  await act(() =>
    container.querySelector<HTMLButtonElement>(".publish-search-clear")!.click()
  )
  expect(input.value).toBe("")
  expect(manage).not.toHaveBeenCalled()
})
