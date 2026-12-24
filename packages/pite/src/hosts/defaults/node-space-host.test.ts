import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { BlobStore } from "../../storage/blob-store"
import { NodeSpaceHost } from "./node-space-host"

function makePng(width: number, height: number): Uint8Array {
  const buf = new Uint8Array(24)
  buf.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 0)
  buf.set([0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52], 8)
  const view = new DataView(buf.buffer)
  view.setUint32(16, width, false)
  view.setUint32(20, height, false)
  return buf
}

describe("NodeSpaceHost", () => {
  let rootDir: string
  let homeDir: string
  let spaceDir: string
  let blobStore: BlobStore
  let host: NodeSpaceHost
  const spaceId = "space-demo"

  beforeEach(async () => {
    rootDir = await mkdtemp(join(tmpdir(), "pite-spacehost-test-"))
    homeDir = join(rootDir, "home")
    spaceDir = join(rootDir, "space")
    await mkdir(homeDir, { recursive: true })
    await mkdir(spaceDir, { recursive: true })
    blobStore = new BlobStore(homeDir)
    host = new NodeSpaceHost(blobStore, [
      { spaceId, rootPath: spaceDir, name: "Demo Space" },
    ])
  })

  afterEach(async () => {
    await rm(rootDir, { recursive: true, force: true })
  })

  it("reads/writes text files with revision conflict checks and undoChangeSet", async () => {
    await host.createText(spaceId, "notes/todo.md", "# Todo\n- item 1\n")
    const read1 = await host.readText(spaceId, "notes/todo.md")
    expect(read1.content).toContain("item 1")

    // Stale revision must fail
    await expect(
      host.saveText(spaceId, "notes/todo.md", "# Changed\n", "stale-rev")
    ).rejects.toThrow(/revision|conflict|changed/i)

    const saved = await host.saveText(
      spaceId,
      "notes/todo.md",
      "# Todo\n- item 1\n- item 2\n",
      read1.revision
    )
    expect(saved.saved).toBe(true)
    expect(saved.changeId).toBeTruthy()
    expect((await host.readText(spaceId, "notes/todo.md")).content).toContain(
      "item 2"
    )

    // Undo restores previous content
    await host.undoChangeSet(spaceId, saved.changeId!)
    const restored = await host.readText(spaceId, "notes/todo.md")
    expect(restored.content).not.toContain("item 2")
  })

  it("creates, queries, and mutates a real .eidos file with revision checks and callId idempotency", async () => {
    // 1. Create a real .eidos file
    const created = await host.mutateEidos(
      spaceId,
      {
        path: "tasks.eidos",
        action: "create_file",
      },
      null
    )
    expect(created.saved).toBe(true)

    // Add a Score number field to Table 1
    const q0 = await host.queryEidos(spaceId, {
      path: "tasks.eidos",
      table: "Table 1",
    })
    await host.mutateEidos(
      spaceId,
      {
        path: "tasks.eidos",
        action: "add_field",
        table: "Table 1",
        fields: [{ name: "Score", type: "number" }],
      },
      q0.readPrecondition
    )

    // 2. Query read-only to get readPrecondition
    const q1 = await host.queryEidos(spaceId, {
      path: "tasks.eidos",
      table: "Table 1",
    })
    expect(q1.table).toBe("Table 1")
    expect(q1.total).toBe(0)
    expect(q1.readPrecondition.revision).toBeTruthy()

    // 3. Insert rows with idempotencyKey
    const insertReq = {
      path: "tasks.eidos",
      action: "insert_rows" as const,
      table: "Table 1",
      content: JSON.stringify([
        { Name: "Build Pite", Score: 5 },
        { Name: "Half", Score: 1.5 },
      ]),
    }
    const ins1 = await host.mutateEidos(
      spaceId,
      insertReq,
      q1.readPrecondition,
      {
        idempotencyKey: "call-insert-1",
      }
    )
    expect(ins1.saved).toBe(true)
    expect(ins1.inserted).toBe(2)

    // Replaying the same idempotencyKey does not double-insert
    const insReplay = await host.mutateEidos(
      spaceId,
      insertReq,
      q1.readPrecondition,
      { idempotencyKey: "call-insert-1" }
    )
    expect(insReplay.inserted).toBe(2)

    const q2 = await host.queryEidos(spaceId, {
      path: "tasks.eidos",
      table: "Table 1",
    })
    expect(q2.total).toBe(2)

    // 4. Stale revision precondition is rejected on update
    await expect(
      host.mutateEidos(
        spaceId,
        {
          path: "tasks.eidos",
          action: "update_rows",
          table: "Table 1",
          content: JSON.stringify([
            { rowId: q2.rows[0]!.rowId, fields: { Name: "Updated" } },
          ]),
        },
        q1.readPrecondition
      )
    ).rejects.toThrow(/revision|conflict|stale/i)

    // 5. Explicit-lossy field conversion (number 1.5 -> integer) triggers onLossyConfirm
    let confirmCalls = 0
    await expect(
      host.mutateEidos(
        spaceId,
        {
          path: "tasks.eidos",
          action: "convert_field",
          table: "Table 1",
          field: "Score",
          targetType: "integer",
        },
        q2.readPrecondition,
        {
          onLossyConfirm: async (details) => {
            confirmCalls++
            expect(details.from).toBe("number")
            expect(details.to).toBe("integer")
            return false
          },
        }
      )
    ).rejects.toThrow(/not approved/i)
    expect(confirmCalls).toBe(1)

    // Approve lossy conversion
    const approved = await host.mutateEidos(
      spaceId,
      {
        path: "tasks.eidos",
        action: "convert_field",
        table: "Table 1",
        field: "Score",
        targetType: "integer",
      },
      q2.readPrecondition,
      {
        onLossyConfirm: async () => true,
      }
    )
    expect(approved.saved).toBe(true)
  })

  it("reads and saves images via BlobStore MediaRef without inline base64", async () => {
    const png = makePng(64, 48)
    await writeFile(join(spaceDir, "cover.png"), png)

    const readRef = await host.readMedia(spaceId, "cover.png")
    expect(readRef.kind).toBe("blob")
    expect(readRef.mimeType).toBe("image/png")
    expect(JSON.stringify(readRef)).not.toContain(
      Buffer.from(png).toString("base64")
    )

    const saved = await host.saveGeneratedImage(spaceId, readRef)
    expect(saved.path).toMatch(/^assets\/generated-.*\.png$/)
  })
})
