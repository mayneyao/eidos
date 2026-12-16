// @vitest-environment jsdom
import { act } from "react"
import { createRoot } from "react-dom/client"
import { expect, it, vi } from "vitest"
import type { PiChangeSet } from "../../../shared/agent/pi"
import {
  computeVersionTextDiff,
  type VersionTextDiffComputationRequest,
} from "../../version-text-diff-computation"
import { FieldHistory } from "../../../runtime/agent/field-history"
import { TurnCard, TurnReview } from "./agent-turn-card"
import { mergeTurnChanges, turnReceipts } from "./agent-turn-changes"

vi.mock("../../pierre-text-diff-surface", () => ({
  preparePierreTextDiff: async () => {},
  default: ({
    diff,
    layout,
    softWrap,
  }: {
    diff: ReturnType<typeof computeVersionTextDiff>
    layout: string
    softWrap: boolean
  }) => (
    <div
      data-layout={layout}
      data-wrap={softWrap}
      data-start={diff.hunks[0].additionStart}
    >
      {diff.additionLines.join("")}
    </div>
  ),
}))
function stubWorker() {
  vi.stubGlobal(
    "Worker",
    class {
      onmessage?: (event: {
        data: { diff: ReturnType<typeof computeVersionTextDiff> }
      }) => void
      postMessage(input: VersionTextDiffComputationRequest) {
        this.onmessage?.({ data: { diff: computeVersionTextDiff(input) } })
      }
      terminate() {}
    }
  )
}
it("restores a conversion and recolor from historical queries as one field change", async () => {
  const history = new FieldHistory()
  const path = "memes/source.eidos",
    table = "人物表"
  const base = {
    filePath: path,
    status: "done" as const,
    target: path,
    id: "test",
    action: "",
  }
  function query(type: string, color?: string) {
    history.observe(
      { ...base, name: "eidos_query" },
      undefined,
      JSON.stringify({
        table,
        schema: {
          fields: [
            {
              id: "f",
              name: "Name",
              type,
              options: color ? [{ name: "Gemini", color }] : undefined,
            },
          ],
        },
      }),
      {}
    )
  }
  function save(action: string, revision: string) {
    history.observe(
      { ...base, name: "eidos_mutate", action, changeId: revision },
      { field: "Name", targetType: "select" },
      JSON.stringify({
        saved: true,
        path,
        table,
        tableId: "t",
        revision,
      }),
      {}
    )
  }
  query("text")
  save("convert_field", "45")
  query("select", "red")
  save("set_option_colors", "46")
  query("select", "purple")
  const changes = [...history.changes.values()]
  const second = structuredClone(changes[1])
  if (second.diff?.kind !== "field") throw Error("Missing color change")
  second.diff.baseRevision = "50"
  expect(mergeTurnChanges([changes[0], second]).get(path)).toHaveLength(2)
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true)
  vi.stubGlobal("eidosLite", {
    piChangeSet: async (_: string, id: string) => history.changes.get(id),
  })
  const host = document.createElement("div")
  const root = createRoot(host)
  try {
    const open = vi.fn()
    const view = vi.fn()
    await act(async () =>
      root.render(
        <TurnCard
          spaceId="s"
          ids={["45", "46"]}
          latest
          disabled={false}
          dirtyPaths={[]}
          open={open}
          view={view}
        />
      )
    )
    const button = host.querySelector<HTMLButtonElement>(".pi-turn-open")!
    expect(button.textContent).toBe("Open file")
    await act(async () => button.click())
    expect(open).toHaveBeenCalledExactlyOnceWith({ path, table, tableId: "t" })
    expect(view).not.toHaveBeenCalled()
    await act(async () =>
      host.querySelector<HTMLButtonElement>(".pi-turn-view")!.click()
    )
    expect(view).toHaveBeenCalledExactlyOnceWith(["45", "46"])
    await act(async () =>
      root.render(<TurnReview spaceId="s" ids={["45", "46"]} theme="light" />)
    )
    expect(host.querySelectorAll("details > section")).toHaveLength(1)
    expect(host.textContent).toContain("Name")
    expect(host.textContent).toContain("Text")
    expect(host.textContent).toContain("Select")
    expect(
      host.querySelector('[data-eidos-file-option-color="purple"]')?.textContent
    ).toBe("Gemini")
    expect(host.textContent).not.toContain("Unavailable")
  } finally {
    await act(async () => root.unmount())
    vi.unstubAllGlobals()
  }
})

it("merges adjacent edits without absorbing manual changes", () => {
  const text = (before: string, after: string): PiChangeSet => ({
    path: "a.md",
    status: "available",
    diff: { kind: "text", before, after },
  })
  expect(
    mergeTurnChanges([text("a", "b"), text("b", "c"), text("manual", "d")]).get(
      "a.md"
    )
  ).toEqual([text("a", "c"), text("manual", "d")])
  const activity = {
    id: "id",
    name: "write",
    action: "",
    target: "a.md",
    status: "done" as const,
    changeId: "a",
  }
  expect(
    turnReceipts(
      [
        activity,
        activity,
        { ...activity, changeId: "b", preview: true },
        { ...activity, changeId: "c", status: "failed" as const },
      ].map((a) => ({ role: "assistant", text: "", activity: a }))
    )
  ).toEqual(["a"])
})
it("previews three unique files, counts merged changes and opens the chosen file", async () => {
  const changes: PiChangeSet[] = [
    {
      path: "docs/a.md",
      status: "available",
      diff: { kind: "text", before: "a\n", after: "b\n" },
    },
    {
      path: "docs/a.md",
      status: "available",
      diff: { kind: "text", before: "b\n", after: "c\nd\n" },
    },
    {
      path: "b.md",
      status: "available",
      diff: { kind: "text", before: "", after: "abc\n" },
    },
    {
      path: "c.md",
      status: "available",
      diff: { kind: "text", before: "bye\n", after: "" },
    },
    {
      path: "blog.eidos",
      status: "available",
      table: "Posts",
      diff: { kind: "rows", rows: [{ id: "abc", inserted: true, cells: [] }] },
    },
  ]
  const ids = changes.map((_, i) => String(i))
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true)
  vi.stubGlobal("eidosLite", {
    piChangeSet: async (_: string, id: string) => changes[Number(id)],
  })
  stubWorker()
  const host = document.createElement("div")
  const root = createRoot(host)
  const view = vi.fn()
  const props = {
    spaceId: "s",
    ids,
    latest: true,
    disabled: false,
    dirtyPaths: [],
  }
  const open = vi.fn()
  const files = () => host.querySelectorAll<HTMLButtonElement>(".pi-turn-file")
  const toggle = () =>
    host.querySelector<HTMLButtonElement>(".pi-turn-files [aria-expanded]")!
  try {
    await act(async () =>
      root.render(<TurnCard {...props} view={view} open={open} />)
    )
    expect(host.querySelector(".pi-turn-open")).toBeNull()
    expect(host.textContent).toContain("4 changed files")
    expect(host.textContent).toContain("+3 −2")
    expect(files()).toHaveLength(3)
    expect(files()[0].textContent).toContain("docs/a.md+2 −1")
    expect(toggle().textContent).toBe("Show 1 more file")
    expect(host.querySelector(".pi-turn-undo")).toBeNull()
    await act(async () => toggle().click())
    expect(files()[3].textContent).toContain("1 record")
    await act(async () => files()[3].click())
    expect(open).toHaveBeenCalledWith({ path: "blog.eidos" })
    expect(view).not.toHaveBeenCalled()
    await act(async () =>
      host.querySelector<HTMLButtonElement>(".pi-turn-view")!.click()
    )
    expect(view).toHaveBeenCalledWith(ids)
    await act(async () => toggle().click())
    expect(files()).toHaveLength(3)
    await act(async () => root.render(<TurnCard {...props} />))
    await act(async () => toggle().click())
    await act(async () => files()[3].click())
    expect(host.querySelector("details[open] summary")?.textContent).toBe(
      "blog.eidos"
    )
    expect(host.querySelectorAll("details[open]")).toHaveLength(1)
  } finally {
    await act(async () => root.unmount())
    vi.unstubAllGlobals()
  }
})

it("renders historical patches without enabling undo after a restart", async () => {
  stubWorker()
  const change: PiChangeSet = {
    path: "dashboard.html",
    status: "recorded",
    diff: {
      kind: "patch",
      patch:
        "--- dashboard.html\n+++ dashboard.html\n@@ -1703,2 +1703,3 @@\n unchanged\n-old\n+new\n+more\n",
    },
  }
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true)
  vi.stubGlobal("eidosLite", { piChangeSet: async () => change })
  const host = document.createElement("div")
  const root = createRoot(host)
  try {
    await act(async () =>
      root.render(
        <TurnCard
          spaceId="s"
          ids={["saved"]}
          latest
          disabled={false}
          dirtyPaths={[]}
        />
      )
    )
    expect(host.textContent).toContain("Edited dashboard.html")
    expect(host.textContent).toContain("+2 −1")
    expect(host.querySelector(".pi-turn-undo")).toBeNull()
    await act(async () =>
      host.querySelector<HTMLButtonElement>(".pi-turn-view")!.click()
    )
    await act(async () => {
      await vi.dynamicImportSettled()
    })
    expect(
      host.querySelector(".version-text-diff-surface [data-start='1703']")
        ?.textContent
    ).toContain("new\nmore")
    await act(async () =>
      root.render(
        <TurnReview
          spaceId="s"
          theme="light"
          ids={["saved"]}
          latest
          onExit={vi.fn()}
        />
      )
    )
    await act(async () => {
      await vi.dynamicImportSettled()
    })
    const controls = host.querySelector(".version-history-scope")!
    const [split, unified] = controls.querySelectorAll<HTMLButtonElement>(
      ".version-text-diff-layout button"
    )
    expect(split.getAttribute("aria-pressed")).toBe("true")
    expect(
      host.querySelector('[data-layout="split"][data-wrap="false"]')
    ).toBeTruthy()
    await act(async () => {
      unified.click()
      controls.querySelector<HTMLButtonElement>('[role="switch"]')!.click()
    })
    expect(
      host.querySelector('[data-layout="unified"][data-wrap="true"]')
    ).toBeTruthy()
    await act(async () => split.click())
    expect(
      host.querySelector('[data-layout="split"][data-wrap="true"]')
    ).toBeTruthy()
  } finally {
    await act(async () => root.unmount())
    vi.unstubAllGlobals()
  }
})

it("reviews one inserted row with its final value and undoes in reverse order", async () => {
  const ids = ["insert", "edit"]
  const piChangeSet = vi.fn(
    async (_space: string, id: string, undo = false): Promise<PiChangeSet> => ({
      path: "blog.eidos",
      previousChangeId: id === "edit" ? "insert" : undefined,
      tableId: "posts",
      table: "Posts",
      status: undo ? "undone" : "available",
      diff: {
        kind: "rows",
        rows: [
          {
            id: "abc",
            inserted: id === "insert",
            cells: [
              {
                id: "c",
                name: "Content",
                before: id === "insert" ? undefined : "draft",
                after: id === "insert" ? "draft" : "final",
              },
            ],
          },
        ],
      },
    })
  )
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true)
  vi.stubGlobal("eidosLite", { piChangeSet })
  const host = document.createElement("div"),
    root = createRoot(host),
    view = vi.fn(),
    exit = vi.fn()
  try {
    await act(async () =>
      root.render(
        <>
          <TurnCard
            spaceId="s"
            ids={ids}
            latest
            disabled={false}
            dirtyPaths={[]}
            view={view}
          />
          <TurnReview
            spaceId="s"
            ids={ids}
            latest
            theme="light"
            onExit={exit}
          />
        </>
      )
    )
    expect(host.textContent).toContain("Edited blog.eidos")
    expect(host.textContent).not.toContain("draft")
    expect(host.querySelectorAll("pre")).toHaveLength(1)
    expect(host.querySelector("pre")?.textContent).toContain("final")
    await act(async () =>
      host.querySelector<HTMLButtonElement>(".pi-turn-view")!.click()
    )
    expect(view).toHaveBeenCalledWith(ids)
    const select = host.querySelector("select")!
    await act(async () => {
      select.value = "session"
      select.dispatchEvent(new Event("change", { bubbles: true }))
    })
    expect(exit).toHaveBeenCalledWith(true)
    await act(async () => host.querySelector("button")!.click())
    expect(piChangeSet.mock.calls.filter((c) => c[2]).map((c) => c[1])).toEqual(
      ["edit", "insert"]
    )
  } finally {
    await act(async () => root.unmount())
    vi.unstubAllGlobals()
  }
})
