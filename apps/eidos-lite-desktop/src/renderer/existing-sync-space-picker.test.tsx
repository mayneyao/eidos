// @vitest-environment jsdom
import { act, useState } from "react"
import { createRoot } from "react-dom/client"
import {
  ExistingSyncSpacePicker,
  type ExistingSpaceChoice,
} from "./existing-sync-space-picker"

const encryption = (uuid: string) => ({
  profile: "encrypted-remote-v1" as const,
  version: 1 as const,
  suite: 1 as const,
  uuid,
})

function Harness({
  onChangeSpy,
}: {
  onChangeSpy(choice: ExistingSpaceChoice): void
}) {
  const [choice, setChoice] = useState<ExistingSpaceChoice>(undefined)
  return (
    <ExistingSyncSpacePicker
      choice={choice}
      disabled={false}
      onChange={(next) => {
        setChoice(next)
        onChangeSpy(next)
      }}
    />
  )
}

it("stays lazy in Create new mode, sorts active encrypted Spaces, and shortens duplicate UUID slugs", async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
  const listSyncRepositories = vi.fn().mockResolvedValue({
    repositories: [
      {
        name: "9e58913d-0c63-41ea-b107-f1ca37b9d18d",
        displayName: "testspace",
        remoteUrl: "https://example.test/testspace",
        createdAtMs: 1_000,
        encryption: encryption("11111111-1111-4111-8111-111111111111"),
      },
      {
        name: "23c298cc-feb9-4f50-bc0d-f6c625eca25d",
        displayName: "my-eidos-space",
        remoteUrl: "https://example.test/space-new",
        createdAtMs: 500,
        updatedAtMs: 5_000,
        encryption: encryption("22222222-2222-4222-8222-222222222222"),
      },
      {
        name: "lite-e2ee-f000fc31-66b0-476d-b75c-9ed39c014865",
        displayName: "my-eidos-space",
        remoteUrl: "https://example.test/space-old",
        createdAtMs: 2_000,
        encryption: encryption("33333333-3333-4333-8333-333333333333"),
      },
      {
        name: "deleted-space",
        displayName: "Deleted",
        remoteUrl: "https://example.test/deleted",
        createdAtMs: 9_000,
        status: "deleted",
        encryption: encryption("44444444-4444-4444-8444-444444444444"),
      },
      {
        name: "plain-space",
        displayName: "Unencrypted",
        remoteUrl: "https://example.test/plain",
        createdAtMs: 9_500,
      },
    ],
  })
  Object.defineProperty(window, "eidosLite", {
    configurable: true,
    value: { listSyncRepositories },
  })
  const onChange = vi.fn()
  const host = document.createElement("div")
  const root = createRoot(host)
  try {
    await act(async () => root.render(<Harness onChangeSpy={onChange} />))
    expect(listSyncRepositories).not.toHaveBeenCalled()
    expect(host.querySelector('[role="listbox"]')).toBeNull()

    await act(async () =>
      host
        .querySelector<HTMLButtonElement>(
          'button[role="radio"][data-destination="existing"]'
        )!
        .click()
    )
    expect(listSyncRepositories).toHaveBeenCalledTimes(1)
    expect(onChange).toHaveBeenLastCalledWith(null)
    expect(host.querySelector("select")).toBeNull()

    const options = [
      ...host.querySelectorAll<HTMLButtonElement>('button[role="option"]'),
    ]
    expect(options).toHaveLength(3)
    expect(
      options.map(
        (option) => option.querySelector(".sync-existing-name")?.textContent
      )
    ).toEqual(["my-eidos-space", "my-eidos-space", "testspace"])
    expect(options[0]!.querySelector(".sync-existing-slug")?.textContent).toBe(
      "· 23c298cc"
    )
    expect(options[1]!.querySelector(".sync-existing-slug")?.textContent).toBe(
      "· f000fc31"
    )
    expect(options[2]!.querySelector(".sync-existing-slug")).toBeNull()

    await act(async () => options[0]!.click())
    expect(options[0]!.getAttribute("aria-selected")).toBe("true")
    expect(onChange).toHaveBeenLastCalledWith({
      remoteUrl: "https://example.test/space-new",
      uuid: "22222222-2222-4222-8222-222222222222",
    })

    await act(async () =>
      host
        .querySelector<HTMLButtonElement>(
          'button[role="radio"][data-destination="new"]'
        )!
        .click()
    )
    expect(onChange).toHaveBeenLastCalledWith(undefined)
    expect(host.querySelector('[role="listbox"]')).toBeNull()
  } finally {
    await act(async () => root.unmount())
  }
})

it("retries after a load error and keeps existing Spaces visible while refreshing", async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
  let finishRefresh!: (value: unknown) => void
  const listSyncRepositories = vi
    .fn()
    .mockRejectedValueOnce(new Error("Offline"))
    .mockResolvedValueOnce({
      repositories: [
        {
          name: "space-1",
          displayName: "Notes",
          remoteUrl: "https://example.test/notes",
          createdAtMs: 1_000,
          encryption: encryption("11111111-1111-4111-8111-111111111111"),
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
    value: { listSyncRepositories },
  })
  const host = document.createElement("div")
  const root = createRoot(host)
  try {
    await act(async () =>
      root.render(
        <ExistingSyncSpacePicker
          choice={null}
          disabled={false}
          onChange={vi.fn()}
        />
      )
    )
    expect(host.querySelector('[role="alert"]')?.textContent).toContain(
      "Offline"
    )

    await act(async () =>
      [...host.querySelectorAll("button")]
        .find((button) => button.textContent === "Try again")!
        .click()
    )
    expect(host.querySelector('[role="alert"]')).toBeNull()
    expect(host.textContent).toContain("Notes")

    const refresh = host.querySelector<HTMLButtonElement>(
      'button[aria-label="Refresh"]'
    )!
    await act(async () => refresh.click())
    expect(refresh.getAttribute("aria-busy")).toBe("true")
    expect(host.textContent).toContain("Notes")

    await act(async () =>
      finishRefresh({
        repositories: [
          {
            name: "space-2",
            displayName: "Journal",
            remoteUrl: "https://example.test/journal",
            createdAtMs: 2_000,
            encryption: encryption("22222222-2222-4222-8222-222222222222"),
          },
        ],
      })
    )
    expect(refresh.getAttribute("aria-busy")).toBeNull()
    expect(host.textContent).toContain("Journal")
  } finally {
    await act(async () => root.unmount())
  }
})
