// @vitest-environment jsdom
import { act } from "react"
import { createRoot } from "react-dom/client"
import {
  SyncedRepositoryRow,
  compactSpaceIdentifier,
} from "./synced-repository-row"

it("hides unsupported actions and keeps the existing download action", async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
  const host = document.createElement("div")
  const root = createRoot(host)
  const open = vi.fn()
  try {
    await act(async () =>
      root.render(
        <SyncedRepositoryRow
          repository={{
            name: "notes",
            displayName: "Notes",
            remoteUrl: "https://personal.test/personal/notes",
            createdAtMs: 1,
          }}
          disabled={false}
          onOpen={open}
        />
      )
    )
    expect(host.textContent).toContain("Copy remote address")
    expect(host.textContent).not.toContain("Delete remote Space")
    expect(host.textContent).not.toContain("Rename remote Space")
    await act(async () =>
      host.querySelector<HTMLButtonElement>(".open-synced-row")!.click()
    )
    expect(open).toHaveBeenCalledOnce()
  } finally {
    await act(async () => root.unmount())
  }
})

it("shows deleting until status confirms completion and never opens that repository", async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
  vi.useFakeTimers()
  const manage = vi
    .fn()
    .mockResolvedValueOnce("deleting")
    .mockResolvedValue("deleted")
  Object.defineProperty(window, "eidosLite", {
    configurable: true,
    value: { manageSyncRepository: manage },
  })
  const host = document.createElement("div")
  const root = createRoot(host)
  try {
    await act(async () =>
      root.render(
        <SyncedRepositoryRow
          serverId="custom-server"
          management={{ rename: true, delete: true }}
          repository={{
            name: "stable-id",
            displayName: "Notes",
            remoteUrl: "https://personal.test/personal/stable-id",
            createdAtMs: 1,
          }}
          disabled={false}
          onOpen={vi.fn()}
        />
      )
    )
    await act(async () =>
      [...host.querySelectorAll("button")]
        .find((button) => button.textContent === "Delete remote Space")!
        .click()
    )
    expect(manage).toHaveBeenCalledWith({
      serverId: "custom-server",
      name: "stable-id",
      action: "delete",
    })
    expect(host.textContent).toContain("Deleting remote copy")
    expect(
      host.querySelector<HTMLButtonElement>(".open-synced-row")!.disabled
    ).toBe(true)
    await act(async () => vi.advanceTimersByTimeAsync(1000))
    expect(host.textContent).toContain(
      "Remote Space deleted. Local files are kept."
    )
    expect(host.querySelector("details")).toBeNull()
    expect(host.querySelector(".synced-repository-open-icon")).toBeNull()
  } finally {
    await act(async () => root.unmount())
    vi.useRealTimers()
  }
})

it("disables menu trigger with a spinner while busy and cancels rename on Escape", async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
  let finishManage!: (value: "active") => void
  const manage = vi.fn().mockImplementation(
    () =>
      new Promise<"active">((resolve) => {
        finishManage = resolve
      })
  )
  Object.defineProperty(window, "eidosLite", {
    configurable: true,
    value: { manageSyncRepository: manage },
  })
  const host = document.createElement("div")
  const root = createRoot(host)
  try {
    await act(async () =>
      root.render(
        <SyncedRepositoryRow
          management={{ rename: true, delete: true }}
          repository={{
            name: "notes",
            displayName: "Notes",
            remoteUrl: "https://personal.test/personal/notes",
            createdAtMs: 1,
          }}
          disabled={false}
          onOpen={vi.fn()}
        />
      )
    )
    await act(async () =>
      [...host.querySelectorAll("button")]
        .find((button) => button.textContent === "Rename remote Space")!
        .click()
    )
    const input = host.querySelector<HTMLInputElement>(
      ".synced-repository-rename input"
    )!
    expect(input).not.toBeNull()
    await act(async () => {
      input.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Escape", bubbles: true })
      )
    })
    expect(host.querySelector(".synced-repository-rename")).toBeNull()

    await act(async () =>
      [...host.querySelectorAll("button")]
        .find((button) => button.textContent === "Delete remote Space")!
        .click()
    )
    expect(
      host
        .querySelector(".synced-repository-menu summary")
        ?.getAttribute("aria-disabled")
    ).toBe("true")
    expect(host.querySelector(".synced-repository-spinner")).not.toBeNull()
    expect(host.querySelector(".synced-repository-open-icon")).toBeNull()
    await act(async () => finishManage("active"))
    expect(host.querySelector(".synced-repository-open-icon")).not.toBeNull()
  } finally {
    await act(async () => root.unmount())
  }
})

it("shortens UUID-based remote identifiers while keeping full tooltips", async () => {
  expect(
    compactSpaceIdentifier("lite-e2ee-f000fc31-66b0-476d-b75c-9ed39c014865")
  ).toBe("f000fc31")
  expect(compactSpaceIdentifier("c21f57c0-35be-4392-b238-03fa7ab8ab5b")).toBe(
    "c21f57c0"
  )
  expect(compactSpaceIdentifier("recent-space")).toBe("recent-space")

  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
  const host = document.createElement("div")
  const root = createRoot(host)
  try {
    await act(async () =>
      root.render(
        <SyncedRepositoryRow
          repository={{
            name: "lite-e2ee-f000fc31-66b0-476d-b75c-9ed39c014865",
            displayName: "Long synced staging validation",
            remoteUrl:
              "https://personal.test/personal/lite-e2ee-f000fc31-66b0-476d-b75c-9ed39c014865",
            createdAtMs: 1,
          }}
          disabled={false}
          showIdentifier
          onOpen={vi.fn()}
        />
      )
    )
    const title = host.querySelector<HTMLSpanElement>(
      ".synced-repository-label > span"
    )!
    expect(title.textContent).toBe("Long synced staging validation")
    expect(title.title).toBe("Long synced staging validation")
    const slug = host.querySelector<HTMLSpanElement>(".synced-repository-slug")!
    expect(slug.textContent).toBe("· f000fc31")
    expect(slug.title).toBe("lite-e2ee-f000fc31-66b0-476d-b75c-9ed39c014865")
  } finally {
    await act(async () => root.unmount())
  }
})
