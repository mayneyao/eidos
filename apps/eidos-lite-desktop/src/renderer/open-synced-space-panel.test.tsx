// @vitest-environment jsdom
import { act } from "react"
import { createRoot } from "react-dom/client"
import { OpenSyncedSpacePanel } from "./open-synced-space-panel"
import { compactSpaceAge } from "./synced-repository-row"
import type { EidosSyncProgress } from "../shared/contracts"

it("keeps recent ages compact while retaining day precision in the second week", () => {
  const day = 86_400_000
  expect(
    [0, 60_000, day / 24, day, 7 * day, 13 * day, 14 * day].map(compactSpaceAge)
  ).toEqual(["0m", "1m", "1h", "1d", "1w", "13d", "2w"])
})

it("shows clone progress while opening a Space and clears it after failure", async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
  let notify!: (event: EidosSyncProgress) => void
  let finish!: (result: unknown) => void
  Object.defineProperty(window, "eidosLite", {
    configurable: true,
    value: {
      listCustomSyncServers: vi.fn().mockResolvedValue([]),
      getSyncPasswordSettings: vi.fn().mockResolvedValue({ configured: true }),
      getSyncStatus: vi
        .fn()
        .mockResolvedValue({ account: { state: "signed-in" }, canClone: true }),
      listSyncRepositories: vi.fn().mockResolvedValue({
        repositories: [
          { displayName: "Notes", remoteUrl: "https://example.test/notes" },
        ],
      }),
      cloneSyncRepository: vi.fn().mockImplementation(
        () =>
          new Promise((resolve) => {
            finish = resolve
          })
      ),
      onSyncProgress: vi.fn((listener) => {
        notify = listener
        return () => {}
      }),
      openSettingsDestination: vi.fn(),
    },
  })
  const host = document.createElement("div")
  const root = createRoot(host)
  try {
    await act(async () =>
      root.render(<OpenSyncedSpacePanel platform="darwin" onClose={() => {}} />)
    )
    await act(async () =>
      [...host.querySelectorAll("button")]
        .find(
          (button) =>
            button.querySelector(".synced-repository-label > span")
              ?.textContent === "Notes"
        )!
        .click()
    )
    expect(host.querySelector('[role="progressbar"]')).not.toBeNull()
    expect(host.querySelector('[aria-label="Your synced Spaces"]')).toBeNull()
    await act(async () =>
      notify({
        runId: "clone",
        operation: "clone",
        state: "active",
        phase: "pull",
        detail: "Receiving",
        startedAtMs: 0,
        phaseStartedAtMs: 0,
        elapsedMs: 10,
        transfer: {
          direction: "download",
          transferredBytes: 512,
          totalBytes: 1024,
          bytesPerSecond: 0,
          estimatedRemainingMs: null,
        },
      })
    )
    expect(host.querySelector("progress")?.getAttribute("value")).toBe("512")
    await act(async () =>
      finish({ ok: false, failure: { message: "Connection failed" } })
    )
    expect(host.querySelector('[role="progressbar"]')).toBeNull()
    expect(host.textContent).toContain("Connection failed")
    expect(
      host.querySelector('[aria-label="Your synced Spaces"]')
    ).not.toBeNull()
  } finally {
    await act(async () => root.unmount())
  }
})

it("switches servers without showing a stale list and clones through the selected server", async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
  let resolveOfficial!: (value: unknown) => void
  const official = new Promise((resolve) => {
    resolveOfficial = resolve
  })
  const cloneSyncRepository = vi
    .fn()
    .mockResolvedValue({ ok: true, snapshot: null })
  Object.defineProperty(window, "eidosLite", {
    configurable: true,
    value: {
      listCustomSyncServers: vi.fn().mockResolvedValue([
        {
          id: "home",
          name: "Home server",
          origin: "https://example.test",
          credentialAvailable: true,
        },
      ]),
      getSyncPasswordSettings: vi
        .fn()
        .mockResolvedValue({ configured: true, available: true }),
      getSyncStatus: vi
        .fn()
        .mockResolvedValue({ account: { state: "signed-in" }, canClone: true }),
      listSyncRepositories: vi.fn().mockReturnValue(official),
      listCustomSyncRepositories: vi.fn().mockResolvedValue({
        repositories: [
          {
            name: "notes",
            displayName: "Notes",
            remoteUrl: "https://example.test/personal/notes",
            createdAtMs: 1,
            updatedAtMs: 1795953000000,
          },
        ],
      }),
      cloneSyncRepository,
      openSettingsDestination: vi.fn(),
    },
  })
  const host = document.createElement("div")
  const root = createRoot(host)
  try {
    await act(async () =>
      root.render(<OpenSyncedSpacePanel platform="darwin" onClose={() => {}} />)
    )
    const select = host.querySelector<HTMLSelectElement>("select")!
    await act(async () => {
      select.value = "home"
      select.dispatchEvent(new Event("change", { bubbles: true }))
    })
    expect(host.textContent).toContain("Notes")
    expect(host.querySelector("time")?.dateTime).toBe(
      new Date(1795953000000).toISOString()
    )
    expect(host.querySelector("time")?.textContent).toContain("Updated")
    await act(async () =>
      resolveOfficial({
        repositories: [
          {
            name: "old",
            displayName: "Old Space",
            remoteUrl: "https://official.test/old",
            createdAtMs: 1,
          },
        ],
      })
    )
    expect(host.textContent).not.toContain("Old Space")
    await act(async () =>
      [...host.querySelectorAll("button")]
        .find(
          (button) =>
            button.querySelector(".synced-repository-label > span")
              ?.textContent === "Notes"
        )!
        .click()
    )
    expect(cloneSyncRepository).toHaveBeenCalledWith(
      "https://example.test/personal/notes",
      "Notes",
      undefined,
      { provider: "custom", serverId: "home" }
    )
  } finally {
    await act(async () => root.unmount())
  }
})

it("lets a signed-out user choose a custom server", async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
  Object.defineProperty(window, "eidosLite", {
    configurable: true,
    value: {
      listCustomSyncServers: vi
        .fn()
        .mockResolvedValue([{ id: "home", name: "Home server" }]),
      getSyncPasswordSettings: vi.fn().mockResolvedValue({ configured: false }),
      getSyncStatus: vi.fn(async (selection) =>
        selection.provider === "official"
          ? { account: { state: "signed-out" }, canClone: false }
          : { account: { state: "signed-out" }, canClone: true }
      ),
      listCustomSyncRepositories: vi
        .fn()
        .mockResolvedValue({ repositories: [] }),
      openSettingsDestination: vi.fn(),
    },
  })
  const host = document.createElement("div")
  const root = createRoot(host)
  try {
    await act(async () =>
      root.render(<OpenSyncedSpacePanel platform="darwin" onClose={() => {}} />)
    )
    expect(host.textContent).toContain("Sign in")
    const select = host.querySelector<HTMLSelectElement>("select")!
    await act(async () => {
      select.value = "home"
      select.dispatchEvent(new Event("change", { bubbles: true }))
    })
    expect(host.textContent).toContain("No synced Spaces on this server yet.")
    expect(host.textContent).not.toContain("Sign in")
  } finally {
    await act(async () => root.unmount())
  }
})

it("requests the password for an encrypted Space and clears it on server switch", async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
  const cloneSyncRepository = vi
    .fn()
    .mockResolvedValue({ ok: true, snapshot: null })
  const repository = {
    name: "notes",
    displayName: "Encrypted notes",
    remoteUrl: "https://example.test/personal/notes",
    createdAtMs: 1,
    encryption: {
      profile: "encrypted-remote-v1",
      version: 1,
      suite: 1,
      uuid: "00010203-0405-4607-8809-0a0b0c0d0e0f",
    },
  }
  Object.defineProperty(window, "eidosLite", {
    configurable: true,
    value: {
      listCustomSyncServers: vi
        .fn()
        .mockResolvedValue([{ id: "home", name: "Home server" }]),
      getSyncPasswordSettings: vi.fn().mockResolvedValue({ configured: false }),
      getSyncStatus: vi
        .fn()
        .mockResolvedValue({ account: { state: "signed-in" }, canClone: true }),
      listSyncRepositories: vi.fn().mockResolvedValue({ repositories: [] }),
      listCustomSyncRepositories: vi
        .fn()
        .mockResolvedValue({ repositories: [repository] }),
      cloneSyncRepository,
      openSettingsDestination: vi.fn(),
    },
  })
  const host = document.createElement("div")
  const root = createRoot(host)
  try {
    await act(async () =>
      root.render(<OpenSyncedSpacePanel platform="darwin" onClose={() => {}} />)
    )
    const select = host.querySelector<HTMLSelectElement>("select")!
    await act(async () => {
      select.value = "home"
      select.dispatchEvent(new Event("change", { bubbles: true }))
    })
    await act(async () =>
      [...host.querySelectorAll("button")]
        .find(
          (button) =>
            button.querySelector(".synced-repository-label > span")
              ?.textContent === "Encrypted notes"
        )!
        .click()
    )
    expect(host.querySelector('input[type="password"]')).not.toBeNull()
    expect(cloneSyncRepository).not.toHaveBeenCalled()
    await act(async () => {
      select.value = "official"
      select.dispatchEvent(new Event("change", { bubbles: true }))
    })
    expect(host.querySelector('input[type="password"]')).toBeNull()
    expect(host.textContent).not.toContain("Encrypted notes")
  } finally {
    await act(async () => root.unmount())
  }
})

it("sorts synced Spaces by most recent activity and disambiguates duplicate display names", async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
  Object.defineProperty(window, "eidosLite", {
    configurable: true,
    value: {
      listCustomSyncServers: vi.fn().mockResolvedValue([]),
      getSyncPasswordSettings: vi.fn().mockResolvedValue({ configured: false }),
      getSyncStatus: vi
        .fn()
        .mockResolvedValue({ account: { state: "signed-in" }, canClone: true }),
      listSyncRepositories: vi.fn().mockResolvedValue({
        repositories: [
          {
            name: "older-space",
            displayName: "my-eidos-space",
            remoteUrl: "https://example.test/older-space",
            createdAtMs: 1_000,
          },
          {
            name: "recent-space",
            displayName: "my-eidos-space",
            remoteUrl: "https://example.test/recent-space",
            createdAtMs: 500,
            updatedAtMs: 5_000,
          },
          {
            name: "unique-id",
            displayName: "Unique Space",
            remoteUrl: "https://example.test/unique-id",
            createdAtMs: 2_000,
          },
        ],
      }),
      openSettingsDestination: vi.fn(),
    },
  })
  const host = document.createElement("div")
  const root = createRoot(host)
  try {
    await act(async () =>
      root.render(<OpenSyncedSpacePanel platform="darwin" onClose={() => {}} />)
    )
    const rows = [...host.querySelectorAll(".open-synced-row")]
    expect(
      rows.map(
        (row) =>
          row.querySelector(".synced-repository-label > span")?.textContent
      )
    ).toEqual(["my-eidos-space", "Unique Space", "my-eidos-space"])
    expect(rows[0]!.querySelector(".synced-repository-slug")?.textContent).toBe(
      "· recent-space"
    )
    expect(rows[1]!.querySelector(".synced-repository-slug")).toBeNull()
    expect(rows[2]!.querySelector(".synced-repository-slug")?.textContent).toBe(
      "· older-space"
    )
  } finally {
    await act(async () => root.unmount())
  }
})

it("keeps existing synced Spaces visible while refreshing", async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
  let finishRefresh!: (value: unknown) => void
  const listSyncRepositories = vi
    .fn()
    .mockResolvedValueOnce({
      repositories: [
        {
          name: "notes",
          displayName: "Notes",
          remoteUrl: "https://example.test/notes",
          createdAtMs: 1_000,
        },
      ],
    })
    .mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finishRefresh = resolve
        })
    )
  Object.defineProperty(window, "eidosLite", {
    configurable: true,
    value: {
      listCustomSyncServers: vi.fn().mockResolvedValue([]),
      getSyncPasswordSettings: vi.fn().mockResolvedValue({ configured: false }),
      getSyncStatus: vi
        .fn()
        .mockResolvedValue({ account: { state: "signed-in" }, canClone: true }),
      listSyncRepositories,
      openSettingsDestination: vi.fn(),
    },
  })
  const host = document.createElement("div")
  const root = createRoot(host)
  try {
    await act(async () =>
      root.render(<OpenSyncedSpacePanel platform="darwin" onClose={() => {}} />)
    )
    const refreshButton = host.querySelector<HTMLButtonElement>(
      'button[aria-label="Refresh"]'
    )!
    await act(async () => refreshButton.click())
    expect(host.querySelector(".open-synced-progress")).toBeNull()
    expect(host.textContent).toContain("Notes")
    expect(refreshButton.getAttribute("aria-busy")).toBe("true")
    await act(async () =>
      finishRefresh({
        repositories: [
          {
            name: "notes",
            displayName: "Notes",
            remoteUrl: "https://example.test/notes",
            createdAtMs: 1_000,
          },
          {
            name: "journal",
            displayName: "Journal",
            remoteUrl: "https://example.test/journal",
            createdAtMs: 2_000,
          },
        ],
      })
    )
    expect(refreshButton.getAttribute("aria-busy")).toBeNull()
    expect(host.textContent).toContain("Journal")
  } finally {
    await act(async () => root.unmount())
  }
})
