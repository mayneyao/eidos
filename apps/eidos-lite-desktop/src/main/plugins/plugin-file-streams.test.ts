import fs from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { afterEach, describe, expect, it } from "vitest"
import { PluginFileStreams } from "./plugin-file-streams"

describe("PluginFileStreams", () => {
  const dirs: string[] = []
  const instances: PluginFileStreams[] = []

  afterEach(async () => {
    for (const inst of instances.splice(0)) inst.dispose()
    for (const dir of dirs.splice(0)) {
      await fs.rm(dir, { recursive: true, force: true })
    }
  })

  async function makeRoot() {
    const raw = await fs.mkdtemp(path.join(os.tmpdir(), "eidos-pfs-"))
    const root = await fs.realpath(raw)
    dirs.push(root)
    return root
  }

  it("stats and streams sliced reads in chunks", async () => {
    const root = await makeRoot()
    const payload = Buffer.from("0123456789abcdef")
    await fs.writeFile(path.join(root, "sample.wav"), payload)
    const streams = new PluginFileStreams()
    instances.push(streams)

    const stat = await streams.statFile(root, "sample.wav")
    expect(stat.name).toBe("sample.wav")
    expect(stat.size).toBe(16)
    expect(stat.type).toBe("audio/wav")

    const { streamId, size } = await streams.openRead(
      1,
      "t1",
      root,
      "sample.wav",
      4,
      12
    )
    expect(size).toBe(8)
    const r1 = await streams.read(1, "t1", streamId, 3)
    expect(Buffer.from(r1.data, "base64").toString()).toBe("456")
    expect(r1.done).toBe(false)
    const r2 = await streams.read(1, "t1", streamId, 10)
    expect(Buffer.from(r2.data, "base64").toString()).toBe("789ab")
    expect(r2.done).toBe(true)
  })

  it("writes atomically via temp file and discards temp file on abort", async () => {
    const root = await makeRoot()
    await fs.writeFile(path.join(root, "out.txt"), "original")
    const streams = new PluginFileStreams()
    instances.push(streams)

    // Aborted write leaves original intact and cleans up temp file
    const w1 = await streams.openWrite(1, "t1", root, "out.txt")
    await streams.write(
      1,
      "t1",
      w1.streamId,
      Buffer.from("partial").toString("base64")
    )
    await streams.abortWrite(1, "t1", w1.streamId)
    expect(await fs.readFile(path.join(root, "out.txt"), "utf8")).toBe(
      "original"
    )
    expect(await fs.readdir(root)).toEqual(["out.txt"])

    // Committed write with keepExistingData appends cleanly
    const w2 = await streams.openWrite(1, "t1", root, "out.txt", {
      keepExistingData: true,
    })
    await streams.write(
      1,
      "t1",
      w2.streamId,
      Buffer.from("+appended").toString("base64")
    )
    await streams.commitWrite(1, "t1", w2.streamId)
    expect(await fs.readFile(path.join(root, "out.txt"), "utf8")).toBe(
      "original+appended"
    )
    expect(await fs.readdir(root)).toEqual(["out.txt"])
  })

  it("enforces per-owner stream limit and cleans up on closeOwner", async () => {
    const root = await makeRoot()
    await fs.writeFile(path.join(root, "a.bin"), Buffer.alloc(32))
    const streams = new PluginFileStreams({ maxStreamsPerOwner: 2 })
    instances.push(streams)

    await streams.openRead(1, "t1", root, "a.bin")
    await streams.openRead(1, "t1", root, "a.bin")
    await expect(
      streams.openRead(1, "t1", root, "a.bin")
    ).rejects.toMatchObject({
      code: "BUSY",
    })

    streams.closeOwner(1)
    const reopened = await streams.openRead(1, "t1", root, "a.bin")
    expect(reopened.streamId).toBeTruthy()
  })
})
