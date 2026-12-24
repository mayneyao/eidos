import http from "node:http"
import https from "node:https"
import { networkInterfaces, hostname } from "node:os"
import {
  createHash,
  randomBytes,
  randomUUID,
  X509Certificate,
} from "node:crypto"
import fs from "node:fs/promises"
import path from "node:path"
import { Readable, Transform } from "node:stream"
import { PeerTransferTracker } from "./peer-transfer"
import type { PeerTransferDetail } from "../../shared/contracts"
import {
  transitionPeerActivity,
  type PeerActivitySnapshot,
  type PeerSyncActivityState,
  type PeerTransferDirection,
} from "../../shared/peer-sync-state"
import { pipeline } from "node:stream/promises"
import { createRequire } from "node:module"
import QRCode from "qrcode"
import {
  createGraftRemoteHandler,
  GraftProtocolError,
} from "@eidos.space/graft-remote"
import { PeerObjectStore } from "./object-store"
import { PeerAdvertisement } from "./peer-discovery"
import { peerLanAddresses } from "./peer-addresses"
import type { SpaceSession } from "../space/space-session"
import type * as Selfsigned from "selfsigned"
import type { AddressInfo } from "node:net"
import { TransformStream, type ReadableStream } from "node:stream/web"

const digest = (value: string) =>
  createHash("sha256").update(value).digest("hex")
const secret = () => randomBytes(32).toString("base64url")
export function renderPeerPairingCode(value: string): Promise<string> {
  // Integer module pixels and a full quiet zone remain readable with several endpoints.
  return QRCode.toDataURL(value, { scale: 4, margin: 4 })
}
type Device = {
  id: string
  name: string
  restricted?: boolean
  spaceIds?: string[]
  tokenHash: string
  lastSeenAt?: number
}
type Invitation = {
  id: string
  direct?: boolean
  ticket: string
  expires: number
  name?: string
  token?: string
  deviceId?: string
  rejected?: boolean
}
export type PeerPairingRequest = { id: string; name: string; expires: number }
export type PeerStatus = {
  transfers?: PeerTransferDetail[]
  running: boolean
  invitation?: string
  invitationId?: string
  qr?: string
  pending?: string
  devices: { id: string; name: string; lastSeenAt?: number }[]
  deviceName?: string
  error?: string
  activity?: PeerActivitySnapshot
}

export class PeerService {
  private static readonly hosts = new Map<
    string,
    {
      ready: Promise<{ private: string; cert: string }>
      devices: Device[]
      tokenHashes: Map<string, Device>
      write: Promise<void>
      services: Set<PeerService>
    }
  >()
  private host!: {
    ready: Promise<{ private: string; cert: string }>
    devices: Device[]
    tokenHashes: Map<string, Device>
    write: Promise<void>
    services: Set<PeerService>
  }
  private tls?: https.Server
  private advertisement?: PeerAdvertisement
  private loopback?: http.Server
  private store?: PeerObjectStore
  private incomingStores = new Map<string, PeerObjectStore>()
  private invitation?: Invitation
  private fingerprint = ""
  private address = ""
  private localUrl = ""
  private readonly localToken = secret()
  private activity: PeerStatus["activity"]
  private readonly transfers = new Map<string, number>()
  private readonly transferDetails = new PeerTransferTracker()
  private seeded = false
  private exportedHead: string | null = null
  private remote = ""
  private readonly maxRequestBytes: number
  private readonly remoteHandler: ReturnType<
    typeof createGraftRemoteHandler<{
      backend: PeerObjectStore
      local: boolean
    }>
  >
  // Versioned export cache repairs older caches seeded with unrelated tracking refs.
  private get exportDirectory() {
    return path.join(this.directory, "export-v2")
  }
  private activeSync: Promise<void> | null = null
  private activePreExport: Promise<void> | null = null
  private preExportTimer?: ReturnType<typeof setTimeout>
  private unsubscribeSession?: () => void
  private readonly requests = new Set<Promise<void>>()
  private stopping = false
  private readonly directory: string
  private readonly deviceDirectory: string
  constructor(
    private readonly session: SpaceSession | null,
    userData: string,
    private readonly pairingChanged: (
      request: PeerPairingRequest | null
    ) => void = () => {},
    // Main-process copy follows the Settings language; keys are the English source strings.
    private readonly translate: (message: string) => string = (message) =>
      message,
    options: { maxRequestBytes?: number } = {}
  ) {
    this.maxRequestBytes = options.maxRequestBytes ?? 256 * 1024 * 1024
    this.remoteHandler = createGraftRemoteHandler<{
      backend: PeerObjectStore
      local: boolean
    }>({
      authorize: ({ action, adapterContext }) => {
        if (
          action === "write" &&
          !adapterContext.local &&
          adapterContext.backend === this.store
        )
          throw new GraftProtocolError(
            403,
            "reviewed_history_read_only",
            "Reviewed history is read-only; publish to the device incoming remote"
          )
      },
      backend: ({ adapterContext }) => adapterContext.backend,
      limits: {
        maxRequestBytes: this.maxRequestBytes,
        ...(options.maxRequestBytes !== undefined
          ? { multipartPartBytes: this.maxRequestBytes }
          : {}),
      },
    })
    this.directory = path.join(
      userData,
      "peer-sync",
      session?.canonical.id ?? "gateway"
    )
    this.deviceDirectory = path.join(userData, "peer-sync", "device")
  }
  invitationOnly = false
  private allows(device: Device) {
    return (
      !this.session ||
      Boolean(device.spaceIds?.includes(this.session.canonical.id)) ||
      (!this.invitationOnly && !device.restricted)
    )
  }
  ownsSession(session: SpaceSession): boolean {
    return this.session === session
  }
  async start(pair = true): Promise<PeerStatus> {
    if (this.session?.isClosed)
      throw new Error(
        this.translate("Reopen this Space, then turn on LAN sync.")
      )
    if (this.tls) return pair ? this.invite() : this.status()
    this.stopping = false
    await fs.mkdir(this.directory, { recursive: true, mode: 0o700 })
    const identity = await this.initializeHost()
    this.fingerprint = new X509Certificate(identity.cert).fingerprint256
      .replaceAll(":", "")
      .toLowerCase()
    await fs.mkdir(this.exportDirectory, { recursive: true, mode: 0o700 })
    const identityFile = path.join(this.exportDirectory, "remote-id")
    let remoteId: string
    try {
      remoteId = await fs.readFile(identityFile, "utf8")
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error
      remoteId = randomUUID()
      await fs.writeFile(identityFile, remoteId, { mode: 0o600, flag: "wx" })
    }
    this.remote = `eidos-peer-${remoteId}`
    this.seeded = await fs.stat(path.join(this.exportDirectory, "seeded")).then(
      () => true,
      () => false
    )
    this.store = new PeerObjectStore(this.exportDirectory)
    this.exportedHead = this.readExportedMainHead()
    try {
      const status = await this.startServers(identity)
      await this.session?.refreshPeerSources(
        this.localUrl,
        this.localToken,
        this.remote,
        this.host.devices.map((device) => device.id)
      )
      if (this.session) {
        this.unsubscribeSession = this.session.onChanged((snapshot) => {
          if (
            !this.stopping &&
            snapshot.graft.initialized &&
            snapshot.graft.currentHead &&
            snapshot.graft.currentHead !== this.exportedHead
          ) {
            this.schedulePreExport(150)
          }
        })
        this.schedulePreExport(50)
      }
      return pair ? this.invite() : status
    } catch (error) {
      await this.close()
      throw error
    }
  }
  private async initializeHost() {
    let host = PeerService.hosts.get(this.deviceDirectory)
    if (!host) {
      const state = {
        ready: Promise.resolve({ private: "", cert: "" }),
        devices: [] as Device[],
        tokenHashes: new Map<string, Device>(),
        write: Promise.resolve(),
        services: new Set<PeerService>(),
      }
      state.ready = this.loadDeviceIdentity().then(async (identity) => {
        try {
          state.devices = JSON.parse(
            await fs.readFile(
              path.join(this.deviceDirectory, "devices.json"),
              "utf8"
            )
          )
          for (const device of state.devices)
            state.tokenHashes.set(device.tokenHash, device)
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error
        }
        return identity
      })
      PeerService.hosts.set(this.deviceDirectory, state)
      host = state
    }
    this.host = host
    return host.ready
  }
  private async loadDeviceIdentity() {
    await fs.mkdir(this.deviceDirectory, { recursive: true, mode: 0o700 })
    const identityPath = path.join(this.deviceDirectory, "identity.json")
    let identity: { private: string; cert: string }
    try {
      identity = JSON.parse(await fs.readFile(identityPath, "utf8"))
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error
      const { generate } = createRequire(import.meta.url)(
        "selfsigned"
      ) as typeof Selfsigned
      identity = await generate(
        [{ name: "commonName", value: "Eidos device sync" }],
        { keySize: 2048, algorithm: "sha256" }
      )
      await fs.writeFile(
        identityPath,
        JSON.stringify({ private: identity.private, cert: identity.cert }),
        { mode: 0o600, flag: "wx" }
      )
    }
    return identity
  }
  private async startServers(identity: {
    private: string
    cert: string
  }): Promise<PeerStatus> {
    const handle = (
      request: http.IncomingMessage,
      response: http.ServerResponse
    ) => {
      const task = this.handle(request, response)
        .catch(() => {
          if (response.destroyed) return
          if (!response.headersSent)
            response.writeHead(500, { "Content-Type": "application/json" })
          response.end(
            JSON.stringify({
              error: "Device sync request failed; local files are unchanged",
            })
          )
        })
        .finally(() => this.requests.delete(task))
      this.requests.add(task)
    }
    this.loopback = http.createServer(handle)
    this.loopback.keepAliveTimeout = 30_000
    this.loopback.on("connection", (socket) => socket.setNoDelay(true))
    await new Promise<void>((resolve, reject) => {
      this.loopback!.once("error", reject)
      this.loopback!.listen(0, "127.0.0.1", resolve)
    })
    this.localUrl = `graft+http://127.0.0.1:${(this.loopback.address() as AddressInfo).port}/peer/space`
    this.tls = https.createServer(
      { key: identity.private, cert: identity.cert, minVersion: "TLSv1.2" },
      handle
    )
    this.tls.keepAliveTimeout = 30_000
    this.tls.on("secureConnection", (socket) => socket.setNoDelay(true))
    const portFile = path.join(this.directory, "port")
    const port = await fs.readFile(portFile, "utf8").then(
      (value) => Number(value),
      () => 0
    )
    await new Promise<void>((resolve, reject) => {
      this.tls!.once("error", reject)
      this.tls!.listen(port, "0.0.0.0", resolve)
    })
    await fs.writeFile(
      portFile,
      String((this.tls.address() as AddressInfo).port),
      { mode: 0o600 }
    )
    const ip = peerLanAddresses(networkInterfaces())[0]
    if (!ip) {
      await this.close()
      throw new Error(
        this.translate("Connect this computer to a local network first")
      )
    }
    this.address = `https://${ip}:${(this.tls.address() as AddressInfo).port}`
    this.host.services.add(this)
    this.advertisement = new PeerAdvertisement(
      (this.tls.address() as AddressInfo).port,
      this.fingerprint,
      this.session?.canonical.id ?? "device"
    )
    if (this.exportedHead) this.advertisement.updateRevision(this.exportedHead)
    this.advertisement.start()
    return this.status()
  }
  async invite(direct = false): Promise<PeerStatus> {
    const port = (this.tls?.address() as AddressInfo | null)?.port
    const urls = port
      ? peerLanAddresses(networkInterfaces()).map(
          (ip) => `https://${ip}:${port}`
        )
      : []
    if (!urls.length)
      throw new Error(
        this.translate("Connect this computer to a local network first")
      )
    this.address = urls[0]
    this.pairingChanged(null)
    this.invitation = {
      id: randomUUID(),
      ticket: secret(),
      direct,
      expires: Date.now() + 5 * 60_000,
    }
    const value =
      "eidos-peer:" +
      Buffer.from(
        JSON.stringify({
          version: 1,
          ...(direct ? { openSpace: true } : {}),
          url: this.address,
          urls,
          fingerprint: this.fingerprint,
          ticket: this.invitation.ticket,
          space: this.session?.canonical.id ?? "device",
          name: hostname(),
        })
      ).toString("base64url")
    return {
      ...this.status(),
      invitation: value,
      qr: await renderPeerPairingCode(value),
    }
  }
  status(): PeerStatus {
    const invite = this.invitation
    const activeInvite =
      invite && invite.expires > Date.now() && !invite.token && !invite.rejected
        ? invite
        : undefined
    return {
      invitationId: activeInvite?.id,
      transfers: this.transferDetails.snapshot(),
      running: Boolean(this.tls),
      deviceName: hostname(),
      activity: this.transfers.size
        ? {
            device: [...this.transfers.keys()].join("、"),
            state: "syncing",
            updatedAt: Date.now(),
          }
        : this.activity,
      pending: activeInvite?.name,
      devices: (this.host?.devices ?? [])
        .filter((device) => this.allows(device))
        .map(({ id, name, lastSeenAt }) => ({
          id,
          name,
          lastSeenAt,
        })),
    }
  }
  async knownStatus(): Promise<PeerStatus> {
    if (this.host) return this.status()
    try {
      const devices: Device[] = JSON.parse(
        await fs.readFile(
          path.join(this.deviceDirectory, "devices.json"),
          "utf8"
        )
      )
      return {
        ...this.status(),
        devices: devices.map(({ id, name, lastSeenAt }) => ({
          id,
          name,
          lastSeenAt,
        })),
      }
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error
      return this.status()
    }
  }
  async approve(allow: boolean, requestId?: string) {
    const invitation = this.invitation
    if (
      !invitation?.name ||
      invitation.expires <= Date.now() ||
      invitation.token ||
      invitation.rejected ||
      (requestId !== undefined && invitation.id !== requestId)
    )
      throw new Error("Pairing request expired")
    if (!allow) {
      invitation.rejected = true
      this.pairingChanged(null)
      return this.status()
    }
    invitation.token = secret()
    invitation.deviceId = randomUUID()
    this.pairingChanged(null)
    const added = {
      id: invitation.deviceId,
      name: invitation.name,
      tokenHash: digest(invitation.token),
    }
    this.host.devices.push(added)
    this.host.tokenHashes.set(added.tokenHash, added)
    await this.saveDevices()
    return this.status()
  }
  cancelInvite() {
    if (this.invitation && !this.invitation.token) {
      this.invitation.rejected = true
      this.pairingChanged(null)
    }
    return this.status()
  }
  async revoke(id: string) {
    await this.initializeHost()
    this.host.devices = this.host.devices.filter((device) => device.id !== id)
    this.host.tokenHashes.clear()
    for (const device of this.host.devices)
      this.host.tokenHashes.set(device.tokenHash, device)
    for (const service of this.host.services)
      if (service.invitation?.deviceId === id) service.invitation = undefined
    await this.saveDevices()
    return this.status()
  }
  private async saveDevices() {
    const task = this.host.write.then(async () => {
      const file = path.join(this.deviceDirectory, "devices.json")
      await fs.writeFile(file + ".tmp", JSON.stringify(this.host.devices), {
        mode: 0o600,
      })
      await fs.rename(file + ".tmp", file)
    })
    this.host.write = task.catch(() => {})
    await task
  }
  private incomingStore(id: string) {
    let store = this.incomingStores.get(id)
    if (!store) {
      store = new PeerObjectStore(
        path.join(this.directory, "incoming", id),
        this.store,
        { maxObjectBytes: this.maxRequestBytes }
      )
      this.incomingStores.set(id, store)
    }
    return store
  }
  private readExportedMainHead(): string | null {
    const value = this.store?.readText("refs/heads/main")?.trim() ?? ""
    return /^[a-f0-9]{64}$/.test(value) ? value : null
  }
  private refreshExportedHead(reportedHead?: string | null): string | null {
    const actual = this.store
      ? this.readExportedMainHead()
      : reportedHead && /^[a-f0-9]{64}$/.test(reportedHead)
        ? reportedHead
        : null
    this.exportedHead = actual
    this.advertisement?.updateRevision(actual)
    return actual
  }
  private schedulePreExport(delayMs = 150) {
    if (this.stopping || !this.session || this.session.isClosed) return
    if (this.preExportTimer) clearTimeout(this.preExportTimer)
    this.preExportTimer = setTimeout(() => {
      this.preExportTimer = undefined
      if (
        this.stopping ||
        !this.session ||
        this.session.isClosed ||
        this.activeSync ||
        this.activePreExport
      )
        return
      const session = this.session
      const currentExported = this.readExportedMainHead()
      const task = session
        .exportPeerHead(
          this.localUrl,
          this.localToken,
          this.remote,
          currentExported
        )
        .then((head) => {
          if (!this.stopping) {
            this.refreshExportedHead(head)
          }
        })
        .catch(() => {})
        .finally(() => {
          if (this.activePreExport === task) this.activePreExport = null
        })
      this.activePreExport = task
    }, delayMs)
    this.preExportTimer.unref()
  }
  private synchronize(deviceId?: string) {
    // Do not coalesce requests from different devices: each incoming head
    // must be fetched and reviewed. SpaceSession serializes repository work.
    const session = this.session
    if (!session) throw new Error("Device gateway has no Space")
    if (this.preExportTimer) {
      clearTimeout(this.preExportTimer)
      this.preExportTimer = undefined
    }
    const task = (this.activeSync ?? Promise.resolve())
      .catch(() => {})
      .then(() => this.activePreExport?.catch(() => {}))
      .then(() => {
        const currentExported = this.readExportedMainHead()
        this.exportedHead = currentExported
        return session.syncPeerRemote(
          this.localUrl,
          this.localToken,
          deviceId ? true : this.seeded,
          deviceId
            ? this.localUrl.replace("/peer/space", `/incoming/${deviceId}`)
            : undefined,
          this.remote,
          deviceId ? `${this.remote}-${deviceId}` : this.remote,
          currentExported
        )
      })
      .then(async (head) => {
        await fs.writeFile(path.join(this.exportDirectory, "seeded"), "1", {
          mode: 0o600,
        })
        this.seeded = true
        this.refreshExportedHead(head)
      })
    const active = task.finally(() => {
      if (this.activeSync === active) this.activeSync = null
    })
    this.activeSync = active
    return this.activeSync
  }
  private async handle(
    incoming: http.IncomingMessage,
    response: http.ServerResponse
  ) {
    const url = new URL(incoming.url ?? "/", "https://peer.invalid")
    // Release HEAD metadata probe sockets promptly while pooling GET/read-bundle
    // and artifact reads across the tunnel so multi-file sync reuses TLS sessions.
    if (
      incoming.method === "HEAD" &&
      !url.pathname.includes("/raw/store/files/")
    )
      response.setHeader("Connection", "close")
    const bearer = incoming.headers.authorization?.replace(/^Bearer /, "") ?? ""
    const local =
      incoming.socket.localAddress === "127.0.0.1" && bearer === this.localToken
    const bearerHash = bearer ? digest(bearer) : ""
    const device = bearerHash
      ? (this.host.tokenHashes.get(bearerHash) ??
        this.host.devices.find((entry) => entry.tokenHash === bearerHash))
      : undefined
    const authorized = local || Boolean(device)
    const json = (status: number, value: unknown) => {
      response.writeHead(status, {
        "Content-Type": "application/json",
        "Cache-Control": "no-store",
      })
      response.end(JSON.stringify(value))
    }
    if (this.stopping && !local)
      return json(503, { error: "Device sync is stopping" })
    if (url.pathname === "/pair/cancel" && incoming.method === "POST") {
      if (!this.invitation || bearer !== this.invitation.ticket)
        return json(403, { error: "Pairing code expired" })
      // A cancelled wait must not revoke an already accepted device.
      if (!this.invitation.token) {
        this.invitation = undefined
        this.pairingChanged(null)
      }
      return json(200, { state: "cancelled" })
    }
    if (url.pathname === "/pair" && incoming.method === "POST") {
      const invitation = this.invitation
      if (
        !invitation ||
        invitation.expires < Date.now() ||
        bearer !== invitation.ticket
      )
        return json(403, { error: "Pairing code expired" })
      if (invitation.rejected) return json(200, { state: "rejected" })
      if (invitation.token) {
        this.invitation = undefined
        return json(200, {
          state: "approved",
          token: invitation.token,
          deviceId: invitation.deviceId,
        })
      }
      let body = ""
      for await (const chunk of incoming) {
        body += chunk
        if (body.length > 4096) return json(413, { error: "Request too large" })
      }
      const { name, existingToken } = JSON.parse(body) as {
        name?: unknown
        existingToken?: unknown
      }
      if (this.invitation !== invitation || invitation.expires <= Date.now())
        return json(403, { error: "Pairing code expired" })
      if (invitation.rejected) return json(200, { state: "rejected" })
      if (typeof name !== "string" || !name.trim() || name.length > 80)
        return json(400, { error: "Invalid device name" })
      if (invitation.direct && this.session) {
        this.invitation = undefined
        const spaceId = this.session.canonical.id
        const known =
          typeof existingToken === "string" && existingToken
            ? this.host.tokenHashes.get(digest(existingToken))
            : undefined
        const token = known ? String(existingToken) : secret()
        const phone: Device = known ?? {
          id: randomUUID(),
          name,
          tokenHash: digest(token),
          restricted: true,
        }
        if (!known) {
          this.host.devices.push(phone)
          this.host.tokenHashes.set(phone.tokenHash, phone)
        }
        phone.spaceIds = [...new Set([...(phone.spaceIds ?? []), spaceId])]
        await this.saveDevices()
        return json(200, { state: "approved", token, deviceId: phone.id })
      }
      if (invitation.name && invitation.name !== name)
        return json(409, { error: "Another device is pairing" })
      if (!invitation.name) {
        invitation.name = name
        this.pairingChanged({
          id: invitation.id,
          name,
          expires: invitation.expires,
        })
      }
      return json(202, { state: "pending" })
    }
    if (
      !authorized ||
      (device && url.pathname !== "/spaces" && !this.allows(device))
    )
      return json(401, { error: "Device is not authorized" })
    const transferDirection: PeerTransferDirection =
      url.pathname === "/sync"
        ? "merging"
        : url.pathname.startsWith("/peer/incoming")
          ? "receiving"
          : "sending"
    const transfer =
      device && this.session && !local && url.pathname !== "/spaces"
        ? this.transferDetails.begin(device.id, device.name, transferDirection)
        : undefined
    if (transfer) {
      const finish = () =>
        transfer.finish(
          !response.writableFinished
            ? "Connection closed before transfer finished"
            : response.statusCode >= 400
              ? `HTTP ${response.statusCode}`
              : undefined
        )
      response.once("finish", finish)
      response.once("close", finish)
    }
    if (device) device.lastSeenAt = Date.now()
    if (device && this.session && url.pathname !== "/spaces") {
      const name = device.name
      this.transfers.set(name, (this.transfers.get(name) ?? 0) + 1)
      let finished = false
      const finish = () => {
        if (finished) return
        finished = true
        const count = (this.transfers.get(name) ?? 1) - 1
        if (count) this.transfers.set(name, count)
        else this.transfers.delete(name)
        const nextState: PeerSyncActivityState =
          response.writableFinished && response.statusCode < 400
            ? "completed"
            : "failed"
        this.activity = transitionPeerActivity(
          this.activity,
          {
            device: name,
            state: nextState,
            updatedAt: Date.now(),
          },
          { fromTransferFinish: true }
        )
      }
      response.once("finish", finish)
      response.once("close", finish)
    }
    if (url.pathname === "/spaces" && incoming.method === "POST") {
      return json(200, {
        spaces: [...this.host.services]
          .filter(
            (service) =>
              !service.stopping &&
              service.session &&
              !service.session.isClosed &&
              (!device || service.allows(device))
          )
          .map((service) => ({
            id: service.session!.canonical.id,
            name: path.basename(service.session!.canonical.root),
            url: `https://${incoming.socket.localAddress?.replace(/^::ffff:/, "") || new URL(service.address).hostname}:${(service.tls!.address() as AddressInfo).port}`,
          })),
      })
    }
    if (url.pathname === "/sync" && incoming.method === "POST") {
      if (!this.session || this.session.isClosed)
        return json(409, {
          // Phone hosts match this substring to show their own localized copy.
          error: "Space is closed. Open it and turn on device sync.",
        })
      try {
        let body = ""
        for await (const chunk of incoming) {
          transfer?.received(Buffer.byteLength(chunk))
          body += chunk
          if (body.length > 4096)
            return json(413, { error: "Request too large" })
        }
        const publish = body
          ? (JSON.parse(body) as { incoming?: unknown }).incoming === true
          : false
        if (publish && !device)
          return json(400, { error: "A paired device is required" })
        if (
          this.seeded &&
          (await this.session.getSyncMergeStatus()).state === "merging"
        ) {
          const spaceName = path.basename(this.session.canonical.root)
          this.activity = transitionPeerActivity(this.activity, {
            device: device?.name,
            spaceName,
            state: "review",
            updatedAt: Date.now(),
          })
          return json(200, {
            state: "needs_review",
            protocol: 2,
            space: this.session.canonical.id,
            spaceName,
            ...(device ? { device: device.name } : {}),
          })
        }
        this.activity = transitionPeerActivity(this.activity, {
          device: device?.name,
          state: "syncing",
          updatedAt: Date.now(),
        })
        await this.synchronize(publish ? device!.id : undefined)
        this.activity = transitionPeerActivity(this.activity, {
          ...this.activity,
          state: "completed",
          updatedAt: Date.now(),
        })
        return json(200, {
          state: "ready",
          protocol: 2,
          ...(this.exportedHead ? { head: this.exportedHead } : {}),
        })
      } catch (error) {
        transfer?.fail(
          error instanceof Error
            ? error.message
            : "Device histories require review"
        )
        this.activity = transitionPeerActivity(this.activity, {
          device: device?.name,
          state: "failed",
          updatedAt: Date.now(),
        })
        if (
          (await this.session.getSyncMergeStatus().catch(() => undefined))
            ?.state === "merging"
        ) {
          const spaceName = path.basename(this.session.canonical.root)
          this.activity = transitionPeerActivity(this.activity, {
            device: device?.name,
            spaceName,
            state: "review",
            updatedAt: Date.now(),
          })
          return json(200, {
            state: "needs_review",
            protocol: 2,
            space: this.session.canonical.id,
            spaceName,
            ...(device ? { device: device.name } : {}),
          })
        }
        return json(409, {
          error:
            error instanceof Error
              ? error.message
              : "Device histories require review",
        })
      }
    }
    if (url.pathname === "/updates" && incoming.method === "POST") {
      // Unlike /sync this never checkpoints the desktop worktree or consumes
      // incoming history. Older gateways return 404; phones quietly retry later.
      if (!device || !this.session || this.session.isClosed)
        return json(409, { error: "Space is closed or device is not paired" })
      try {
        const currentExported = this.readExportedMainHead()
        const head = await this.session.exportPeerHead(
          this.localUrl,
          this.localToken,
          this.remote,
          currentExported
        )
        const exported = this.refreshExportedHead(head)
        return json(200, {
          protocol: 1,
          space: this.session.canonical.id,
          head: head ? exported : null,
        })
      } catch {
        return json(409, { error: "Committed device history is unavailable" })
      }
    }
    if (url.pathname === "/incoming/seed" && incoming.method === "POST") {
      // Seed an empty per-device incoming branch ref with a reviewed desktop
      // base commit so the device's first incremental push avoids re-uploading
      // the full repository history. Never overwrites an existing incoming ref.
      if (!device || !this.session || this.session.isClosed)
        return json(409, { error: "Space is closed or device is not paired" })
      try {
        let body = ""
        for await (const chunk of incoming) {
          body += chunk
          if (body.length > 4096)
            return json(413, { error: "Request too large" })
        }
        const baseHead = body
          ? (JSON.parse(body) as { baseHead?: unknown }).baseHead
          : undefined
        if (typeof baseHead !== "string" || !/^[a-f0-9]{64}$/.test(baseHead))
          return json(400, { error: "Invalid base head" })
        const store = this.incomingStore(device.id)
        if (store.head("refs/heads/main")) {
          return json(200, {
            seeded: false,
            alreadySeeded: true,
            reason: "already_seeded",
          })
        }
        if (!this.seeded)
          return json(200, {
            seeded: false,
            alreadySeeded: false,
            reason: "not_reviewed",
          })
        const exportedHead = this.readExportedMainHead()
        const reviewed =
          Boolean(exportedHead) &&
          (baseHead === exportedHead ||
            (await this.session.isReviewedCommit(baseHead, exportedHead)))
        if (!reviewed)
          return json(200, {
            seeded: false,
            alreadySeeded: false,
            reason: "base_not_exported",
          })
        const seeded = await store.putIfAbsent(
          "refs/heads/main",
          new TextEncoder().encode(`${baseHead}\n`)
        )
        return json(
          200,
          seeded
            ? { seeded: true, alreadySeeded: false, reason: "seeded" }
            : { seeded: false, alreadySeeded: true, reason: "already_seeded" }
        )
      } catch {
        return json(400, { error: "Invalid incoming seed request" })
      }
    }
    if (!this.session)
      return json(404, { error: "Choose an offered Space first" })
    const parts = url.pathname.split("/").slice(1).map(decodeURIComponent)
    let backend = this.store!
    if (parts[0] === "peer" && parts[1] === "incoming" && device) {
      backend = this.incomingStore(device.id)
    } else if (
      parts[0] === "incoming" &&
      local &&
      this.host.devices.some((entry) => entry.id === parts[1])
    ) {
      backend = this.incomingStore(parts[1])
    } else if (parts[0] !== "peer" || parts[1] !== "space")
      return json(404, { error: "Not found" })
    const request = new Request(url, {
      method: incoming.method,
      headers: incoming.headers as Record<string, string>,
      ...(!["GET", "HEAD"].includes(incoming.method ?? "GET")
        ? {
            body: Readable.toWeb(incoming).pipeThrough(
              new TransformStream({
                transform(chunk: Uint8Array, controller) {
                  transfer?.received(chunk.byteLength)
                  controller.enqueue(chunk)
                },
              })
            ),
            duplex: "half",
          }
        : {}),
    } as RequestInit)
    const result = await this.remoteHandler({
      request,
      route: {
        namespace: "peer",
        repository: "space",
        operation: parts[2],
        objectPath: parts.slice(3).join("/") || undefined,
      },
      adapterContext: { backend, local },
    })
    // A rejected streaming upload can leave unread bytes in the request. Do
    // not let its client reuse that connection for the verification GET.
    // Preserve pooling for successful uploads and ordinary file reads.
    if (
      result.status >= 400 &&
      !["GET", "HEAD"].includes(incoming.method ?? "GET")
    )
      response.setHeader("Connection", "close")
    response.writeHead(result.status, Object.fromEntries(result.headers))
    if (result.body)
      await pipeline(
        Readable.fromWeb(result.body as unknown as ReadableStream<Uint8Array>),
        new Transform({
          transform(chunk: Buffer, _encoding, callback) {
            transfer?.sent(chunk.byteLength)
            callback(null, chunk)
          },
        }),
        response
      )
    else response.end()
  }
  async close() {
    this.stopping = true
    if (this.preExportTimer) {
      clearTimeout(this.preExportTimer)
      this.preExportTimer = undefined
    }
    this.unsubscribeSession?.()
    this.unsubscribeSession = undefined
    this.advertisement?.close()
    this.advertisement = undefined
    this.host?.services.delete(this)
    this.invitation = undefined
    this.pairingChanged(null)
    // Let accepted repository operations finish before closing their object store.
    await this.activePreExport?.catch(() => {})
    await this.activeSync?.catch(() => {})
    for (const server of [this.tls, this.loopback])
      if (server) {
        server.closeAllConnections()
        await new Promise<void>((resolve) => server.close(() => resolve()))
      }
    this.tls = undefined
    this.loopback = undefined
    await Promise.allSettled([...this.requests])
    this.store?.close()
    this.store = undefined
    for (const store of this.incomingStores.values()) store.close()
    this.incomingStores.clear()
  }
}
