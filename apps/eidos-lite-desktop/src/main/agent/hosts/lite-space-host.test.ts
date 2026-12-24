import { mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { SpaceSession } from "../../space/space-session"
import { createLiteSpaceHost } from "./lite-space-host"

vi.mock("electron", () => ({
  shell: { trashItem: vi.fn(async () => {}) },
}))

interface FakeSession {
  canonical: { id: string; name: string; root: string }
  readOnly: boolean
  readFileMeta: ReturnType<typeof vi.fn>
  patchFileMeta: ReturnType<typeof vi.fn>
  patchAgentFileMeta: ReturnType<typeof vi.fn>
  getAgentFileMetaSchema: ReturnType<typeof vi.fn>
}

function fakeSession(
  spaceId: string,
  root: string,
  overrides?: Partial<FakeSession>
): FakeSession {
  return {
    canonical: { id: spaceId, name: spaceId, root },
    readOnly: false,
    readFileMeta: vi.fn(async () => ({ status: "review" })),
    patchFileMeta: vi.fn(async () => ({ status: "done" })),
    patchAgentFileMeta: vi.fn(async () => ({ status: "done" })),
    getAgentFileMetaSchema: vi.fn(async () => ({
      configured: true,
      fields: [
        { name: "Status", key: "status", type: "select", writable: true },
      ],
    })),
    ...overrides,
  }
}

describe("createLiteSpaceHost file meta", () => {
  let root: string
  let otherRoot: string
  let session: FakeSession
  let other: FakeSession
  let onSpaceChanged: ReturnType<
    typeof vi.fn<(spaceId: string, paths: string[]) => void>
  >
  let host: ReturnType<typeof createLiteSpaceHost>

  beforeEach(async () => {
    root = await realpath(
      await mkdtemp(path.join(tmpdir(), "lite-space-host-"))
    )
    otherRoot = await realpath(
      await mkdtemp(path.join(tmpdir(), "lite-space-host-b-"))
    )
    await writeFile(path.join(root, "note.txt"), "hello")
    await mkdir(path.join(root, "folder"))
    await writeFile(path.join(otherRoot, "note.txt"), "other")
    session = fakeSession("space-a", root)
    other = fakeSession("space-b", otherRoot)
    onSpaceChanged = vi.fn<(spaceId: string, paths: string[]) => void>()
    const sessions = new Map([
      ["space-a", session],
      ["space-b", other],
    ])
    host = createLiteSpaceHost({
      resolveSession: (spaceId) =>
        sessions.get(spaceId) as unknown as SpaceSession | undefined,
      blobStore: {} as never,
      skills: { list: vi.fn(async () => []) } as never,
      contributions: {
        catalog: vi.fn(async () => ({ tools: [], skills: [] })),
      } as never,
      publishEngine: { remapBindings: () => {} } as never,
      onSpaceChanged,
    })
  })

  afterEach(async () => {
    await rm(root, { recursive: true, force: true })
    await rm(otherRoot, { recursive: true, force: true })
  })

  it("advertises xmeta support in getInfo", async () => {
    await expect(host.getInfo("space-a")).resolves.toMatchObject({
      spaceId: "space-a",
      xmeta: true,
      readOnly: false,
    })
    await expect(host.getInfo("missing")).rejects.toThrow(
      "Space unavailable: missing"
    )
  })

  it("reads meta for one existing ordinary file in the fixed namespace", async () => {
    await expect(host.readFileMeta!("space-a", "./note.txt")).resolves.toEqual({
      status: "review",
    })
    expect(session.readFileMeta).toHaveBeenCalledWith(
      "note.txt",
      "space.eidos.meta"
    )
  })

  it("rejects missing, directory and protected paths without calling the session", async () => {
    for (const relPath of [
      "missing.txt",
      "folder",
      ".eidos/config.json",
      "folder/.eidos/x.txt",
      "doc.eidos",
      "doc.EIDOS",
      ".env",
      "notes/.env",
      ".hidden/todo.md",
      "notes\\todo.md",
      ".graft/state",
      "../escape.txt",
      "/absolute.txt",
    ]) {
      await expect(host.readFileMeta!("space-a", relPath)).rejects.toThrow()
      await expect(
        host.patchFileMeta!("space-a", relPath, { set: { a: 1 } })
      ).rejects.toThrow()
    }
    expect(session.readFileMeta).not.toHaveBeenCalled()
    expect(session.patchAgentFileMeta).not.toHaveBeenCalled()
    expect(onSpaceChanged).not.toHaveBeenCalled()
  })

  it("rechecks the bound session and read-only flag after the file check", async () => {
    const switching = fakeSession("space-a", root)
    let current: FakeSession = switching
    Object.defineProperty(switching, "canonical", {
      configurable: true,
      get() {
        queueMicrotask(() => {
          current = other
        })
        return { id: "space-a", name: "space-a", root }
      },
    })
    const switchingHost = createLiteSpaceHost({
      resolveSession: () => current as unknown as SpaceSession | undefined,
      blobStore: {} as never,
      skills: { list: vi.fn(async () => []) } as never,
      contributions: {
        catalog: vi.fn(async () => ({ tools: [], skills: [] })),
      } as never,
      publishEngine: { remapBindings: () => {} } as never,
      onSpaceChanged,
    })
    await expect(
      switchingHost.patchFileMeta!("space-a", "note.txt", {
        set: { a: 1 },
      })
    ).rejects.toThrow("Space unavailable: space-a")
    expect(switching.patchAgentFileMeta).not.toHaveBeenCalled()
    expect(onSpaceChanged).not.toHaveBeenCalled()

    current = switching
    switching.readOnly = false
    Object.defineProperty(switching, "canonical", {
      configurable: true,
      get() {
        queueMicrotask(() => {
          switching.readOnly = true
        })
        return { id: "space-a", name: "space-a", root }
      },
    })
    await expect(
      switchingHost.patchFileMeta!("space-a", "note.txt", {
        set: { a: 1 },
      })
    ).rejects.toThrow("Space is read-only")
    expect(switching.patchAgentFileMeta).not.toHaveBeenCalled()
  })

  it("patches meta, returns the latest values and notifies with the normalized path", async () => {
    const patch = { set: { status: "done", retries: 2 }, remove: ["old"] }
    await expect(
      host.patchFileMeta!("space-a", "note.txt", patch)
    ).resolves.toEqual({ status: "done" })
    expect(session.patchAgentFileMeta).toHaveBeenCalledWith(
      "note.txt",
      patch,
      expect.any(Function)
    )
    expect(session.patchFileMeta).not.toHaveBeenCalled()
    expect(onSpaceChanged).toHaveBeenCalledWith("space-a", ["note.txt"])
  })

  it("reads the agent file-meta schema for the bound Space only", async () => {
    await expect(host.getFileMetaSchema!("space-a")).resolves.toEqual({
      configured: true,
      fields: [
        { name: "Status", key: "status", type: "select", writable: true },
      ],
    })
    expect(session.getAgentFileMetaSchema).toHaveBeenCalledTimes(1)
    await expect(host.getFileMetaSchema!("unknown")).rejects.toThrow(
      "Space unavailable"
    )
  })

  it("forbids writes in a read-only Space", async () => {
    session.readOnly = true
    await expect(
      host.patchFileMeta!("space-a", "note.txt", { set: { a: 1 } })
    ).rejects.toThrow("read-only")
    expect(session.patchAgentFileMeta).not.toHaveBeenCalled()
    await expect(host.readFileMeta!("space-a", "note.txt")).resolves.toEqual({
      status: "review",
    })
  })

  it("rejects invalid patches before touching the session", async () => {
    await expect(
      host.patchFileMeta!("space-a", "note.txt", {
        set: { status: "x" },
        remove: ["status"],
      })
    ).rejects.toThrow()
    await expect(
      host.patchFileMeta!("space-a", "note.txt", {
        namespace: "other.ns",
      } as never)
    ).rejects.toThrow()
    expect(session.patchAgentFileMeta).not.toHaveBeenCalled()
    expect(onSpaceChanged).not.toHaveBeenCalled()
  })

  it("propagates the session Spark gate and does not notify on failure", async () => {
    session.patchAgentFileMeta.mockRejectedValue(new Error("Activate Spark"))
    await expect(
      host.patchFileMeta!("space-a", "note.txt", { set: { a: 1 } })
    ).rejects.toThrow("Activate Spark")
    expect(onSpaceChanged).not.toHaveBeenCalled()
  })

  it("never crosses Spaces", async () => {
    await host.patchFileMeta!("space-b", "note.txt", { set: { a: 1 } })
    expect(other.patchAgentFileMeta).toHaveBeenCalledTimes(1)
    expect(other.patchFileMeta).not.toHaveBeenCalled()
    expect(session.patchAgentFileMeta).not.toHaveBeenCalled()
    await expect(host.readFileMeta!("space-b", "missing.txt")).rejects.toThrow()
    expect(other.readFileMeta).not.toHaveBeenCalled()
    await expect(host.readFileMeta!("unknown", "note.txt")).rejects.toThrow(
      "Space unavailable"
    )
  })
})
