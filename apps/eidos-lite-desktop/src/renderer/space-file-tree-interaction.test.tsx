// @vitest-environment jsdom
import { act, useState } from "react"
import { createRoot } from "react-dom/client"
import { afterEach, expect, it, vi } from "vitest"
import fs from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { SpaceFileTree } from "./space-file-tree"
import type { SpaceTreeEntry } from "../shared/contracts"
import { FileTree } from "@pierre/trees"
import { readSpaceFilterTree } from "../main/space/filter-files"
import { listSpaceDirectory } from "../main/space/space-paths"
import { filterExplorerEntries } from "./explorer-file-filter"

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

it.each([
  { source: "complete", folder: "docs" },
  { source: "complete", folder: "empty" },
  { source: "lazy", folder: "docs" },
  { source: "lazy", folder: "empty" },
])(
  "loads only unscanned directories when opening $folder from a $source snapshot",
  async ({ source, folder }) => {
    vi.stubGlobal(
      "ResizeObserver",
      class {
        observe() {}
        unobserve() {}
        disconnect() {}
      }
    )
    vi.stubGlobal(
      "IntersectionObserver",
      class {
        observe() {}
        unobserve() {}
        disconnect() {}
      }
    )
    const directory = await fs.mkdtemp(
      path.join(os.tmpdir(), "explorer-loaded-")
    )
    const host = document.createElement("div")
    document.body.append(host)
    const root = createRoot(host)
    const resets = vi.spyOn(FileTree.prototype, "resetPaths")
    let finish!: () => void
    const load = vi.fn(
      (_relativePath: string) =>
        new Promise<void>((resolve) => {
          finish = resolve
        })
    )
    try {
      await fs.mkdir(path.join(directory, "docs"))
      await fs.mkdir(path.join(directory, "empty"))
      await fs.mkdir(path.join(directory, "generated"))
      await fs.writeFile(path.join(directory, "docs/note.md"), "fixture")
      await fs.writeFile(path.join(directory, ".gitignore"), "generated/\n")
      // The ignore-only path deliberately has no ordinary file conditions.
      const complete = filterExplorerEntries(
        await readSpaceFilterTree(directory, null, true),
        []
      )
      const entries =
        source === "complete"
          ? complete
          : await listSpaceDirectory(directory, null)
      function Harness() {
        const [current, setCurrent] = useState(entries)
        return (
          <SpaceFileTree
            entries={current}
            fileFilter={[]}
            activePath={null}
            renameRequest={null}
            onOpen={vi.fn()}
            onSelect={vi.fn()}
            onMove={vi.fn()}
            onMoveError={vi.fn()}
            onRename={vi.fn()}
            onRenameError={vi.fn()}
            onContextMenu={vi.fn()}
            onLoadDirectory={async (relativePath) => {
              await load(relativePath)
              setCurrent((previous) =>
                previous.map((entry) =>
                  entry.relativePath === relativePath
                    ? complete.find(
                        (item) => item.relativePath === relativePath
                      )!
                    : entry
                )
              )
            }}
          />
        )
      }
      await act(async () => root.render(<Harness />))
      const model = resets.mock.contexts[0]!
      if (!(model instanceof FileTree)) throw new Error("Missing tree model")
      const item = model.getItem(folder + "/")!
      if (!("collapse" in item)) throw new Error("Missing folder")
      await act(async () => item.collapse())
      const tree = host.querySelector("[data-space-file-tree]")!.shadowRoot!
      await act(async () =>
        tree.querySelector(`[data-item-path="${folder}/"]`)!.dispatchEvent(
          new MouseEvent("click", {
            bubbles: true,
            composed: true,
            detail: 1,
          })
        )
      )
      const announcement = () =>
        host.querySelector(".space-file-tree-announcement")!.textContent
      if (source === "complete") {
        expect(load).not.toHaveBeenCalled()
        expect(announcement()).not.toContain("Loading")
      } else {
        expect(
          entries.find((entry) => entry.name === folder)?.childrenLoaded
        ).toBe(false)
        expect(load).toHaveBeenCalledExactlyOnceWith(folder)
        expect(announcement()).toContain("Loading")
        await act(async () => finish())
        expect(announcement()).not.toContain("Loading")
      }
      expect(
        complete.find((entry) => entry.name === folder)?.childrenLoaded
      ).toBe(true)
      if (folder === "empty")
        expect(
          complete.find((entry) => entry.name === folder)?.children
        ).toEqual([])
    } finally {
      await act(async () => root.unmount())
      host.remove()
      await fs.rm(directory, { recursive: true, force: true })
    }
  }
)

it("retains collapsed folders and the open document when a type filter hides its file", async () => {
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    }
  )
  vi.stubGlobal(
    "IntersectionObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    }
  )
  const host = document.createElement("div")
  document.body.append(host)
  const root = createRoot(host)
  const resets = vi.spyOn(FileTree.prototype, "resetPaths")
  const onOpen = vi.fn()
  const file = (name: string, relativePath = name): SpaceTreeEntry => ({
    name,
    relativePath,
    kind: "file",
    size: 0,
    modifiedAtMs: 0,
  })
  const props = {
    entries: [
      file("note.md"),
      {
        ...file("docs"),
        kind: "directory" as const,
        childrenLoaded: true,
        children: [file("photo.png", "docs/photo.png")],
      },
      {
        ...file("notes"),
        kind: "directory" as const,
        childrenLoaded: true,
        children: [file("nested.md", "notes/nested.md")],
      },
    ],
    activePath: "note.md",
    renameRequest: null,
    onOpen,
    onSelect: vi.fn(),
    onMove: vi.fn(),
    onMoveError: vi.fn(),
    onRename: vi.fn(),
    onRenameError: vi.fn(),
    onContextMenu: vi.fn(),
    onLoadDirectory: vi.fn(),
  }
  try {
    await act(async () => root.render(<SpaceFileTree {...props} />))
    const model = resets.mock.contexts[0]!
    if (!(model instanceof FileTree)) throw new Error("Missing tree model")
    const folder = model.getItem("notes/")!
    if (!("expand" in folder)) throw new Error("Missing folder")
    await act(async () => folder.expand())
    expect(model.getItem("note.md")!.isSelected()).toBe(true)
    await act(async () =>
      root.render(<SpaceFileTree {...props} fileFilter={[".png"]} />)
    )
    expect(model.getItem("note.md")).toBeNull()
    expect(model.getItem("notes/")).toBeNull()
    expect(model.getItem("docs/photo.png")).not.toBeNull()
    const retained = model.getItem("docs/")!
    expect("isExpanded" in retained && retained.isExpanded()).toBe(false)
    await act(async () =>
      root.render(<SpaceFileTree {...props} fileFilter={[]} />)
    )
    expect(model.getItem("note.md")!.isSelected()).toBe(true)
    const restored = model.getItem("notes/")!
    expect("isExpanded" in restored && restored.isExpanded()).toBe(true)
    expect(onOpen).not.toHaveBeenCalled()
    await act(async () => root.render(<SpaceFileTree {...props} filtering />))
    expect(
      host.querySelector(".space-file-tree-shell")?.getAttribute("aria-busy")
    ).toBe("true")
    const retry = vi.fn()
    await act(async () =>
      root.render(
        <SpaceFileTree
          {...props}
          filterError="Ignore rules could not be read"
          onRetryFilter={retry}
        />
      )
    )
    expect(host.querySelector('[role="alert"]')).toBeTruthy()
    await act(async () =>
      host.querySelector<HTMLButtonElement>('[role="alert"] button')!.click()
    )
    expect(retry).toHaveBeenCalledOnce()
  } finally {
    await act(async () => root.unmount())
    host.remove()
  }
})

it("rehydrates an expanded directory when a refresh invalidates its children", async () => {
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    }
  )
  vi.stubGlobal(
    "IntersectionObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    }
  )
  const host = document.createElement("div")
  document.body.append(host)
  const root = createRoot(host)
  const resets = vi.spyOn(FileTree.prototype, "resetPaths")
  const loaded: SpaceTreeEntry[] = [
    {
      name: "docs",
      relativePath: "docs",
      kind: "directory",
      size: 0,
      modifiedAtMs: 1,
      childrenLoaded: true,
      children: [
        {
          name: "note.md",
          relativePath: "docs/note.md",
          kind: "file",
          size: 1,
          modifiedAtMs: 1,
        },
      ],
    },
  ]
  const load = vi.fn(async () => {})
  let invalidate!: () => void
  function Harness() {
    const [entries, setEntries] = useState(loaded)
    invalidate = () =>
      setEntries([
        { ...loaded[0]!, childrenLoaded: false, children: undefined },
      ])
    return (
      <SpaceFileTree
        entries={entries}
        activePath={null}
        renameRequest={null}
        onSelect={vi.fn()}
        onOpen={vi.fn()}
        onMove={vi.fn()}
        onMoveError={vi.fn()}
        onRename={vi.fn()}
        onRenameError={vi.fn()}
        onContextMenu={vi.fn()}
        onLoadDirectory={async () => {
          await load()
          setEntries(loaded)
        }}
      />
    )
  }
  try {
    await act(async () => root.render(<Harness />))
    const model = resets.mock.contexts[0]!
    if (!(model instanceof FileTree)) throw new Error("Missing tree model")
    const expanded = () => {
      const item = model.getItem("docs/")
      return item && "isExpanded" in item && item.isExpanded()
    }
    expect(expanded()).toBe(false)
    const docs = model.getItem("docs/")!
    if (!("expand" in docs)) throw new Error("Missing folder")
    await act(async () => docs.expand())
    await act(async () => invalidate())
    expect(load).toHaveBeenCalledTimes(1)
    expect(expanded()).toBe(true)
    expect(
      host
        .querySelector("[data-space-file-tree]")!
        .shadowRoot!.querySelector('[data-item-path="docs/note.md"]')
    ).not.toBeNull()
  } finally {
    await act(async () => root.unmount())
    host.remove()
  }
})

it.each(["single", "collapse-during-load"])(
  "preserves folder intent across hydration with descending sort: %s",
  async (interaction) => {
    vi.stubGlobal(
      "ResizeObserver",
      class {
        observe() {}
        unobserve() {}
        disconnect() {}
      }
    )
    vi.stubGlobal(
      "IntersectionObserver",
      class {
        observe() {}
        unobserve() {}
        disconnect() {}
      }
    )
    const host = document.createElement("div")
    document.body.append(host)
    const root = createRoot(host)
    const resets = vi.spyOn(FileTree.prototype, "resetPaths")
    let finish!: () => void
    const load = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          finish = resolve
        })
    )
    const initial: SpaceTreeEntry[] = [
      {
        name: "docs",
        relativePath: "docs",
        kind: "directory",
        size: 0,
        modifiedAtMs: 1,
        childrenLoaded: false,
      },
      {
        name: "zzz",
        relativePath: "zzz",
        kind: "directory",
        size: 0,
        modifiedAtMs: 9,
        childrenLoaded: false,
      },
    ]
    function Harness() {
      const [entries, setEntries] = useState(initial)
      const [, select] = useState<SpaceTreeEntry | null>(null)
      return (
        <SpaceFileTree
          sort={{ by: "modified", direction: "descending" }}
          entries={entries}
          activePath={null}
          renameRequest={null}
          onSelect={select}
          onOpen={vi.fn()}
          onMove={vi.fn()}
          onMoveError={vi.fn()}
          onRename={vi.fn()}
          onRenameError={vi.fn()}
          onContextMenu={vi.fn()}
          onLoadDirectory={async () => {
            await load()
            setEntries([
              {
                ...initial[0]!,
                childrenLoaded: true,
                children: [
                  {
                    name: "note.md",
                    relativePath: "docs/note.md",
                    kind: "file",
                    size: 1,
                    modifiedAtMs: 1,
                  },
                ],
              },
              ...initial.slice(1),
            ])
          }}
        />
      )
    }
    try {
      await act(async () => root.render(<Harness />))
      const model = resets.mock.contexts[0]!
      if (!(model instanceof FileTree)) throw new Error("Missing tree model")
      const expanded = () => {
        const item = model.getItem("docs/")
        return item && "isExpanded" in item && item.isExpanded()
      }
      const tree = host.querySelector("[data-space-file-tree]")!.shadowRoot!
      const folder = () =>
        tree.querySelector<HTMLButtonElement>('[data-item-path="docs/"]')!
      const click = async (detail: number) =>
        act(async () => {
          folder().dispatchEvent(
            new MouseEvent("click", { bubbles: true, composed: true, detail })
          )
        })
      await click(1)
      expect(load).toHaveBeenCalledTimes(1)
      expect(expanded()).toBe(true)
      if (interaction === "collapse-during-load") await click(1)
      await act(async () => finish())
      if (interaction === "collapse-during-load") {
        expect(expanded()).toBe(false)
        return
      }
      expect(expanded()).toBe(true)
      expect(
        tree.querySelector('[data-item-path="docs/note.md"]')
      ).not.toBeNull()
      await click(1)
      expect(expanded()).toBe(false)
    } finally {
      await act(async () => root.unmount())
      host.remove()
    }
  }
)
