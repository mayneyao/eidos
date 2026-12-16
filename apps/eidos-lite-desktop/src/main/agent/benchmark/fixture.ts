import { mkdir, writeFile, readFile, readdir } from "node:fs/promises"
import { dirname, join, relative, sep } from "node:path"
import { SpaceSession } from "../../space/space-session"
import { GraftClient } from "../../graft/graft-client"
import { GraftInProcessTransport } from "../../graft/graft-in-process-transport"
import { files, path, tasks, type State } from "./cases"

const samplePng =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII="

export async function fixture<T>(
  home: string,
  run: (space: SpaceSession) => Promise<T>
) {
  const root = join(home, "space")
  for (const [name, text] of Object.entries(files)) {
    await mkdir(dirname(join(root, name)), { recursive: true })
    await writeFile(join(root, name), text)
  }
  const graft = new GraftClient({ sdkTransport: new GraftInProcessTransport() })
  try {
    const space = await SpaceSession.create(root, join(home, "state"), {
      graft,
    })
    try {
      await space.createEidosFile("Projects", "任务.eidos", "blank", "备注")
      const { sessionId, snapshot } = await space.openEidosFile(path)
      const id = snapshot.tables[0].table.id
      for (const name of ["负责人", "状态", "预算"])
        await space.callRuntime(sessionId, "addField", [
          id,
          { name, type: name === "预算" ? "number" : "text" },
        ])
      const table = (await space.callRuntime(sessionId, "getSnapshot", []))
        .tables[0]
      const keys = [
        table.fields.find((f) => f.isRecordLabel)!.id,
        ...["负责人", "状态", "预算"].map(
          (name) => table.fields.find((f) => f.name === name)!.id
        ),
      ]
      await space.callRuntime(sessionId, "pasteRows", [
        id,
        tasks.map((row) => ({
          fields: Object.fromEntries(keys.map((key, i) => [key, row[i]])),
        })),
      ])
      await space.closeEidosFile(sessionId)
      await mkdir(join(root, "memes"), { recursive: true })
      await space.createEidosFile("memes", "source.eidos", "blank")
      const source = await space.openEidosFile("memes/source.eidos")
      const sourceId = source.snapshot.tables[0].table.id
      await space.callRuntime(source.sessionId, "updateTable", [
        sourceId,
        { name: "source" },
      ])
      await space.callRuntime(source.sessionId, "addField", [
        sourceId,
        { name: "Trait", type: "text" },
      ])
      const withPhoto = await space.callRuntime(source.sessionId, "addField", [
        sourceId,
        { name: "Photo", type: "file" },
      ])
      const sourceTable = withPhoto.tables[0]
      const name = sourceTable.fields.find((field) => field.isRecordLabel)!
      const trait = sourceTable.fields.find((field) => field.name === "Trait")!
      const photo = sourceTable.fields.find((field) => field.name === "Photo")!
      for (const data of [
        ["Aster", "冷静", "aster.png"],
        ["Birch", "热情", "birch.png"],
      ]) {
        const assets = await space.importEidosFileAssetData(source.sessionId, [
          { name: data[2], data: Buffer.from(samplePng, "base64") },
        ])
        await space.callRuntime(source.sessionId, "insertRow", [
          sourceId,
          {
            [name.id]: data[0],
            [trait.id]: data[1],
            [photo.id]: assets,
          },
        ])
      }
      await space.closeEidosFile(source.sessionId)
      return await run(space)
    } finally {
      await space.close()
    }
  } finally {
    await graft.close()
  }
}
export async function inspect(space: SpaceSession): Promise<State> {
  const root = space.canonical.root
  const result: Record<string, string> = {}
  async function walk(dir: string) {
    for (const entry of await readdir(dir, { withFileTypes: true })) {
      if (entry.name.startsWith(".")) continue
      const absolute = join(dir, entry.name)
      const key = relative(root, absolute).split(sep).join("/")
      if (entry.isDirectory()) await walk(absolute)
      else if (key !== path && !key.startsWith(path + "-"))
        result[key] = entry.isFile()
          ? await readFile(absolute, "utf8")
          : "symlink"
    }
  }
  await walk(root)
  const { snapshot, sessionId } = await space.openEidosFile(path)
  try {
    const table = snapshot.tables[0]
    const fields = table.fields.filter((f) => !f.systemRole)
    const page = await space.callRuntime(sessionId, "getPage", [
      table.table.id,
      0,
      100,
      {},
    ])
    return {
      files: result,
      fields: fields.map((f) => f.name),
      types: fields.map((f) => f.type),
      views: table.views.map((v) => v.name),
      rows: page.rows.map((r) => fields.map((f) => r[f.tableColumnName])),
      ids: page.rows.map((r) => String(r._id)),
      tableId: table.table.id,
      table: table.table.name,
    }
  } finally {
    await space.closeEidosFile(sessionId)
  }
}
