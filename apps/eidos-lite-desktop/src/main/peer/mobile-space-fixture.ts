import fs from "node:fs/promises"
import path from "node:path"
import { GraftClient } from "../graft/graft-client"
import { GraftInProcessTransport } from "../graft/graft-in-process-transport"
import { SpaceSession } from "../space/space-session"

export async function createMobileSpaceFixture(directory: string) {
  const root = path.join(directory, "shared")
  await fs.mkdir(root)
  await fs.writeFile(path.join(root, "note.md"), "Opened directly")
  const session = await SpaceSession.create(root, directory, {
    graft: new GraftClient({ sdkTransport: new GraftInProcessTransport() }),
  })
  try {
    await session.enableVersioning()
    return session
  } catch (error) {
    await session.close()
    throw error
  }
}
