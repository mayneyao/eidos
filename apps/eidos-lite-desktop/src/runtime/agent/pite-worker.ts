import {
  MessagePortTransport,
  PiteAppServer,
  PiteEngine,
  type BlobStore,
  type JsonRpcConnection,
  type MessagePortLike,
} from "@eidos.space/pite"
import type { TurnSkills } from "../../shared/agent/agent-skills"
import type { PiCommand, PiSpaceResponse } from "../../shared/agent/pi"
import { PiAgent } from "./pi-worker"

export { PiAgent } from "./pi-worker"

interface LiteChannelStartParams {
  channelKey: string
  cwd: string
  storage: string
  home?: string
  agentDir?: string
  providerDirs?: string[]
}

type LiteChannelPayload =
  | PiCommand
  | PiSpaceResponse
  | { type: "extensions-reload"; sessionId: string }
  | { type: "extensions-revoke" }
  | {
      type: "skill-turn"
      command: PiCommand
      skills: TurnSkills
      historyEnabled?: boolean
    }

export interface LiteChannelServices {
  blobStore: BlobStore
}

/**
 * Registers multiplexed Eidos Lite desktop chat channels on the shared
 * `pite-worker` JSON-RPC connection. All tabs and windows share ONE worker
 * process, and `session-image` responses are written to `BlobStore` so zero
 * base64 image bytes cross the process boundary.
 */
export function attachLiteChannels(
  rpc: JsonRpcConnection,
  deps: BlobStore | LiteChannelServices
): () => Promise<void> {
  const blobStore = "blobStore" in deps ? deps.blobStore : deps
  const channels = new Map<string, PiAgent>()

  rpc.onRequest("lite/channel.start", async (raw) => {
    const params = raw as LiteChannelStartParams
    const { channelKey, cwd, storage, home, agentDir, providerDirs } = params
    const existing = channels.get(channelKey)
    if (existing) {
      channels.delete(channelKey)
      void existing.run({ type: "stop" }).catch(() => {})
    }
    const agent = new PiAgent(
      cwd,
      storage,
      (event, changes) => {
        if (channels.get(channelKey) !== agent) return
        if (changes) {
          rpc.notify("lite/channel.event", { channelKey, payload: changes })
        }
        if (event.type === "session-image" && event.image) {
          const { sessionId, entryId, index, image } = event
          void blobStore
            .putBytes(Buffer.from(image.data, "base64"), image.mimeType)
            .then(
              (ref) => {
                if (channels.get(channelKey) !== agent) return
                rpc.notify("lite/channel.event", {
                  channelKey,
                  payload: {
                    type: "session-image",
                    sessionId,
                    entryId,
                    index,
                    blobId: ref.blobId,
                  },
                })
              },
              () => {
                if (channels.get(channelKey) !== agent) return
                rpc.notify("lite/channel.event", {
                  channelKey,
                  payload: {
                    type: "session-image",
                    sessionId,
                    entryId,
                    index,
                  },
                })
              }
            )
          return
        }
        rpc.notify("lite/channel.event", { channelKey, payload: event })
      },
      {
        postMessage(req: unknown) {
          if (channels.get(channelKey) !== agent) return
          rpc.notify("lite/channel.message", { channelKey, payload: req })
        },
      },
      agentDir,
      providerDirs,
      home
    )
    channels.set(channelKey, agent)
    return { ok: true }
  })

  rpc.onRequest("lite/channel.post", async (raw) => {
    const { channelKey, payload } = raw as {
      channelKey: string
      payload: LiteChannelPayload
    }
    const agent = channels.get(channelKey)
    if (
      !agent ||
      !payload ||
      typeof payload !== "object" ||
      !("type" in payload)
    ) {
      return { ok: false }
    }
    if (payload.type === "extensions-reload") {
      void agent.reloadExtensions(payload.sessionId)
    } else if (payload.type === "extensions-revoke") {
      void agent.reloadExtensions(null)
    } else if (payload.type === "space-result") {
      agent.receive(payload)
    } else if (payload.type === "skill-turn") {
      void agent.run(payload.command, payload.skills, payload.historyEnabled)
    } else {
      void agent.run(payload)
    }
    return { ok: true }
  })

  rpc.onRequest("lite/channel.dispose", async (raw) => {
    const { channelKey } = raw as { channelKey: string }
    const agent = channels.get(channelKey)
    if (agent) {
      channels.delete(channelKey)
      await agent.run({ type: "stop" }).catch(() => {})
    }
    return { ok: true }
  })

  return async () => {
    const active = [...channels.values()]
    channels.clear()
    await Promise.all(
      active.map((agent) => agent.run({ type: "stop" }).catch(() => {}))
    )
  }
}

const parentPort = (
  process as typeof process & { parentPort?: MessagePortLike }
).parentPort

if (parentPort) {
  const homeDir = process.env.PITE_HOME ?? process.env.EIDOS_HOME
  const engine = new PiteEngine({
    homeDir,
    agentName: "Pite",
  })

  let disposeChannels: (() => Promise<void>) | undefined
  const server = new PiteAppServer(engine, {
    version: process.env.EIDOS_LITE_VERSION ?? "0.45.0",
    onShutdownRequested: async () => {
      await disposeChannels?.()
      await server.close()
      process.exit(0)
    },
  })

  const transport = new MessagePortTransport(parentPort)
  const rpc = server.attach(transport)
  disposeChannels = attachLiteChannels(rpc, {
    blobStore: engine.blobStore,
  })

  transport.onClose(() => {
    void (async () => {
      await disposeChannels?.()
      await engine.shutdown()
      process.exit(0)
    })()
  })
}
