import fs from "node:fs/promises"
import path from "node:path"
import os from "node:os"
import https from "node:https"
import net from "node:net"
import tls from "node:tls"
import { RepositorySession } from "@eidos.space/graft"
import { GraftProtocolError } from "@eidos.space/graft-remote"
import { GraftClient } from "../graft/graft-client"
import { GraftInProcessTransport } from "../graft/graft-in-process-transport"
import {
  resolveMonotonicMergeInstant,
  SpaceSession,
} from "../space/space-session"
import { PeerObjectStore } from "./object-store"
import { PeerService } from "./peer-service"
import { translateEidosLite } from "../../shared/i18n"

describe("LAN device sync", () => {
  it("pairs at device level without opening a Space and retains authorization while stopped", async () => {
    const directory = await fs.mkdtemp(
      path.join(os.tmpdir(), "eidos-device-gateway-")
    )
    const gateway = new PeerService(null, directory)
    try {
      expect((await gateway.knownStatus()).running).toBe(false)
      const invitation = await gateway.start()
      const data = JSON.parse(
        Buffer.from(
          invitation.invitation!.replace("eidos-peer:", ""),
          "base64url"
        ).toString()
      ) as { url: string; ticket: string }
      const identity = JSON.parse(
        await fs.readFile(
          path.join(directory, "peer-sync/device/identity.json"),
          "utf8"
        )
      ) as { cert: string }
      const call = (route: string, token: string, body = {}) =>
        new Promise<{
          status: number
          value: { token: string; spaces: unknown[] }
        }>((resolve, reject) => {
          const request = https.request(
            new URL(route, data.url),
            {
              method: "POST",
              ca: identity.cert,
              checkServerIdentity: () => undefined,
              headers: {
                Authorization: `Bearer ${token}`,
                "Content-Type": "application/json",
              },
            },
            (response) => {
              let text = ""
              response.on("data", (chunk) => (text += chunk))
              response.on("end", () =>
                resolve({
                  status: response.statusCode!,
                  value: JSON.parse(text),
                })
              )
            }
          )
          request.on("error", reject)
          request.end(JSON.stringify(body))
        })
      expect((await call("/pair", data.ticket, { name: "Phone" })).status).toBe(
        202
      )
      await gateway.approve(true)
      const paired = await call("/pair", data.ticket, { name: "Phone" })
      expect((await call("/spaces", paired.value.token)).value.spaces).toEqual(
        []
      )
      expect((await call("/sync", paired.value.token)).status).toBe(409)
      const agent = new https.Agent({ keepAlive: true })
      try {
        const connectionHeader = (route: string, method: "GET" | "HEAD") =>
          new Promise<string | undefined>((resolve, reject) => {
            const request = https.request(
              new URL(route, data.url),
              {
                method,
                agent,
                ca: identity.cert,
                checkServerIdentity: () => undefined,
                headers: { Authorization: `Bearer ${paired.value.token}` },
              },
              (response) => {
                response.resume()
                response.on("end", () => resolve(response.headers.connection))
              }
            )
            request.on("error", reject)
            request.end()
          })
        // HEAD probes release tunnel slots promptly while GET and read-bundle
        // retain HTTP keep-alive pooling to avoid repeated TLS handshakes.
        expect(
          await connectionHeader(
            "/peer/incoming/raw/store/segments/probe",
            "HEAD"
          )
        ).toBe("close")
        expect(
          await connectionHeader(
            "/peer/incoming/raw/store/segments/probe",
            "GET"
          )
        ).toBe("keep-alive")
        for (const method of ["GET", "HEAD"] as const) {
          expect(
            await connectionHeader(
              "/peer/incoming/raw/store/files/probe",
              method
            )
          ).toBe("keep-alive")
        }
      } finally {
        agent.destroy()
      }
      const device = gateway.status().devices[0]
      await gateway.close()
      expect((await gateway.knownStatus()).devices).toEqual([device])
      const fresh = new PeerService(null, directory)
      await fresh.revoke(device.id)
      expect((await fresh.knownStatus()).devices).toEqual([])
    } finally {
      await gateway.close()
      await fs.rm(directory, { recursive: true, force: true })
    }
  })
  it("pairs explicitly, exchanges Graft history, preserves origin, and revokes access", async () => {
    const directory = await fs.mkdtemp(path.join(os.tmpdir(), "eidos-peer-"))
    const root = path.join(directory, "desktop"),
      phone = path.join(directory, "phone")
    await fs.mkdir(root)
    await fs.mkdir(phone)
    await fs.writeFile(path.join(root, "note.md"), "desktop version")
    const graft = new GraftClient({
      sdkTransport: new GraftInProcessTransport(),
    })
    const session = await SpaceSession.create(
      root,
      path.join(directory, "state"),
      { graft }
    )
    const peer = new PeerService(session, path.join(directory, "state"))
    let secondPeer: PeerService | undefined
    let secondSession: SpaceSession | undefined
    let mobile: RepositorySession | undefined
    let proxy: net.Server | undefined
    const sockets = new Set<net.Socket>()
    try {
      await session.enableVersioning()
      await graft.addRemote(
        root,
        "origin",
        "https://cloud.example.test/account/space"
      )
      const invitation = await peer.start()
      const data = JSON.parse(
        Buffer.from(
          invitation.invitation!.replace("eidos-peer:", ""),
          "base64url"
        ).toString()
      ) as { url: string; ticket: string; fingerprint: string }
      const url = new URL(data.url)
      const identity = JSON.parse(
        await fs.readFile(
          path.join(directory, "state/peer-sync", "device", "identity.json"),
          "utf8"
        )
      ) as { cert: string }
      const call = (route: string, token: string, body = {}, endpoint = url) =>
        new Promise<{ status: number; value: Record<string, string> }>(
          (resolve, reject) => {
            const request = https.request(
              new URL(route, endpoint),
              {
                method: "POST",
                ca: identity.cert,
                checkServerIdentity: () => undefined,
                headers: {
                  Authorization: `Bearer ${token}`,
                  "Content-Type": "application/json",
                },
              },
              (response) => {
                let text = ""
                response.on("data", (chunk) => (text += chunk))
                response.on("end", () =>
                  resolve({
                    status: response.statusCode!,
                    value: JSON.parse(text),
                  })
                )
              }
            )
            request.on("error", reject)
            request.end(JSON.stringify(body))
          }
        )
      expect((await call("/sync", "wrong")).status).toBe(401)
      expect((await call("/updates", "wrong")).status).toBe(401)
      expect(
        (await call("/pair", data.ticket, { name: "Test phone" })).status
      ).toBe(202)
      expect(peer.status().pending).toBe("Test phone")
      await peer.approve(true)
      const paired = await call("/pair", data.ticket)
      expect((await call("/pair", data.ticket)).status).toBe(403)
      const token = paired.value.token
      // Rejected uploads must not leave a reusable connection for the client's
      // verification GET (bundled uploads can still have unread request bytes).
      const upload = () =>
        new Promise<{ status: number; connection?: string }>(
          (resolve, reject) => {
            const request = https.request(
              new URL(
                "/peer/incoming/raw-if-not-exists/segments/early-response",
                url
              ),
              {
                method: "PUT",
                ca: identity.cert,
                checkServerIdentity: () => undefined,
                headers: {
                  Authorization: `Bearer ${token}`,
                  "Graft-Protocol": "1",
                  "Content-Length": "6",
                  Connection: "keep-alive",
                },
              },
              (response) => {
                response.resume()
                response.on("end", () => {
                  resolve({
                    status: response.statusCode!,
                    connection: response.headers.connection,
                  })
                  request.destroy()
                })
              }
            )
            request.on("error", reject)
            request.setTimeout(3000, () =>
              request.destroy(new Error("Upload response timed out"))
            )
            request.end("object")
          }
        )
      expect((await upload()).status).toBe(204)
      expect(await upload()).toEqual({ status: 412, connection: "close" })
      const secondRoot = path.join(directory, "second-space")
      await fs.mkdir(secondRoot)
      secondSession = await SpaceSession.create(
        secondRoot,
        path.join(directory, "state"),
        {
          graft: new GraftClient({
            sdkTransport: new GraftInProcessTransport(),
          }),
        }
      )
      secondPeer = new PeerService(secondSession, path.join(directory, "state"))
      const secondInvitation = await secondPeer.start()
      const secondData = JSON.parse(
        Buffer.from(
          secondInvitation.invitation!.replace("eidos-peer:", ""),
          "base64url"
        ).toString()
      ) as { url: string; fingerprint: string }
      expect(secondData.fingerprint).toBe(data.fingerprint)
      expect(
        (await call("/spaces", "wrong", {}, new URL(secondData.url))).status
      ).toBe(401)
      const spaces = await call("/spaces", token, {}, new URL(secondData.url))
      expect(spaces.status).toBe(200)
      expect(spaces.value.spaces).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ id: session.canonical.id }),
          expect.objectContaining({ id: secondSession.canonical.id }),
        ])
      )
      expect(secondPeer.status().pending).toBeUndefined()
      const direct = await peer.invite(true)
      const ticket = JSON.parse(
        Buffer.from(
          direct.invitation!.slice("eidos-peer:".length),
          "base64url"
        ).toString()
      ).ticket
      const firstScan = await call("/pair", ticket, { name: "Direct phone" })
      expect(firstScan.value.state).toBe("approved")
      expect(
        (await call("/pair", ticket, { name: "Direct phone" })).status
      ).toBe(403)
      const scoped = firstScan.value.token
      expect((await call("/spaces", scoped)).value.spaces).toEqual([
        expect.objectContaining({ id: session.canonical.id }),
      ])
      expect(
        (await call("/sync", scoped, {}, new URL(secondData.url))).status
      ).toBe(401)
      const secondCode = await secondPeer.invite(true)
      const invite = JSON.parse(
        Buffer.from(
          secondCode.invitation!.slice("eidos-peer:".length),
          "base64url"
        ).toString()
      )
      expect(invite).toMatchObject({
        openSpace: true,
        space: secondSession.canonical.id,
      })
      const secondScan = await call(
        "/pair",
        invite.ticket,
        {
          name: "Direct phone",
          existingToken: scoped,
        },
        new URL(secondData.url)
      )
      expect(secondScan.value).toMatchObject({
        state: "approved",
        deviceId: firstScan.value.deviceId,
        token: scoped,
      })
      expect((await call("/spaces", scoped)).value.spaces).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ id: session.canonical.id }),
          expect.objectContaining({ id: secondSession.canonical.id }),
        ])
      )
      await peer.revoke(firstScan.value.deviceId)
      await secondPeer.close()
      secondPeer = new PeerService(secondSession, path.join(directory, "state"))
      await secondPeer.start()
      expect(
        (await call("/spaces", token, {}, new URL(secondData.url))).status
      ).toBe(200)
      const prepared = await call("/sync", token)
      expect(prepared.value).toMatchObject({ state: "ready", protocol: 2 })
      expect(typeof prepared.value.head).toBe("string")
      proxy = net.createServer((local) => {
        const remote = tls.connect(
          {
            host: url.hostname,
            port: Number(url.port),
            ca: identity.cert,
            checkServerIdentity: () => undefined,
          },
          () => {
            local.pipe(remote)
            remote.pipe(local)
          }
        )
        sockets.add(local)
        sockets.add(remote)
        local.on("error", () => remote.destroy())
        remote.on("error", () => local.destroy())
      })
      await new Promise<void>((resolve) =>
        proxy!.listen(0, "127.0.0.1", resolve)
      )
      const remoteUrl = `graft+http://127.0.0.1:${(proxy.address() as net.AddressInfo).port}/peer/space`
      mobile = await RepositorySession.open(phone)
      await mobile.init()
      await mobile.configureRemote({
        name: "eidos-peer",
        url: remoteUrl,
        bearerToken: token,
      })
      await mobile.configureRemote({
        name: "eidos-incoming",
        url: remoteUrl.replace("/peer/space", "/peer/incoming"),
        bearerToken: token,
      })
      await mobile.fetch({ remote: "eidos-peer", branch: "main" })
      const plan = await mobile.planMerge({ revision: "eidos-peer/main" })
      await mobile.applyMerge({
        revision: "eidos-peer/main",
        planToken: plan.plan_token,
      })
      expect(await fs.readFile(path.join(phone, "note.md"), "utf8")).toBe(
        "desktop version"
      )
      const committed = (await graft.status(root)).currentHead
      await fs.writeFile(path.join(root, "note.md"), "unsaved desktop work")
      const updates = await call("/updates", token)
      expect(updates.value).toEqual({
        protocol: 1,
        space: session.canonical.id,
        head: committed,
      })
      expect((await graft.status(root)).currentHead).toBe(committed)
      expect((await graft.status(root)).dirty).toBe(true)
      await mobile.fetch({ remote: "eidos-peer", branch: "main" })
      expect(
        (await mobile.planMerge({ revision: "eidos-peer/main" })).kind
      ).toBe("up_to_date")
      await fs.writeFile(path.join(root, "note.md"), "desktop version")
      // Refresh new commits without importing phone history or saving edits.
      await fs.writeFile(
        path.join(root, "committed.md"),
        "new committed version"
      )
      await session.createCheckpoint("new committed version")
      const newHead = (await graft.status(root)).currentHead
      expect((await call("/updates", token)).value.head).toBe(newHead)
      await mobile.fetch({ remote: "eidos-peer", branch: "main" })
      const updatePlan = await mobile.planMerge({ revision: "eidos-peer/main" })
      expect(updatePlan.kind).toBe("fast_forward")
      await mobile.applyMerge({
        revision: "eidos-peer/main",
        planToken: updatePlan.plan_token,
      })
      expect(await fs.readFile(path.join(phone, "committed.md"), "utf8")).toBe(
        "new committed version"
      )
      await fs.writeFile(path.join(phone, "note.md"), "phone version")
      await mobile.addAll()
      await mobile.commit("phone edit")
      // A paired phone may fetch reviewed history, but cannot bypass desktop
      // validation and conflict review by pushing directly into it.
      await expect(
        mobile.push({ remote: "eidos-peer", branch: "main" })
      ).rejects.toThrow()
      await mobile.push({ remote: "eidos-incoming", branch: "main" })
      const completed = await call("/sync", token, { incoming: true })
      expect(completed.value).toMatchObject({ state: "ready", protocol: 2 })
      expect(typeof completed.value.head).toBe("string")
      const transfers = peer.status().transfers!
      expect(transfers).toHaveLength(1)
      expect(transfers[0]!.receivedBytes).toBeGreaterThan(0)
      expect(transfers[0]!.sentBytes).toBeGreaterThan(0)
      expect(transfers[0]!.activeRequests).toBe(0)
      expect(await fs.readFile(path.join(root, "note.md"), "utf8")).toBe(
        "phone version"
      )
      expect(await graft.remoteUrl(root, "origin")).toBe(
        "https://cloud.example.test/account/space"
      )
      expect(
        (await mobile.listRemotes()).remotes.map((remote) => remote.name)
      ).toEqual(["eidos-incoming", "eidos-peer"])
      await fs.writeFile(
        path.join(root, "desktop.md"),
        "desktop independent edit"
      )
      await fs.writeFile(path.join(phone, "phone.md"), "phone independent edit")
      await mobile.addAll()
      await mobile.commit("independent phone edit")
      await mobile.push({ remote: "eidos-incoming", branch: "main" })
      expect(
        (await call("/sync", token, { incoming: true })).value
      ).toMatchObject({
        state: "ready",
        protocol: 2,
      })
      expect(await fs.readFile(path.join(root, "desktop.md"), "utf8")).toBe(
        "desktop independent edit"
      )
      expect(await fs.readFile(path.join(root, "phone.md"), "utf8")).toBe(
        "phone independent edit"
      )
      await mobile.fetch({ remote: "eidos-peer", branch: "main" })
      const merged = await mobile.planMerge({ revision: "eidos-peer/main" })
      await mobile.applyMerge({
        revision: "eidos-peer/main",
        planToken: merged.plan_token,
      })
      expect(await fs.readFile(path.join(phone, "desktop.md"), "utf8")).toBe(
        "desktop independent edit"
      )
      await fs.writeFile(path.join(root, "note.md"), "desktop concurrent edit")
      await fs.writeFile(path.join(phone, "note.md"), "phone concurrent edit")
      await mobile.addAll()
      await mobile.commit("concurrent phone edit")
      await mobile.push({ remote: "eidos-incoming", branch: "main" })
      expect(
        (await call("/sync", token, { incoming: true })).value
      ).toMatchObject({
        state: "needs_review",
        protocol: 2,
        space: session.canonical.id,
        spaceName: path.basename(root),
        device: "Test phone",
      })
      expect(await fs.readFile(path.join(root, "note.md"), "utf8")).toBe(
        "desktop concurrent edit"
      )
      expect(await fs.readFile(path.join(phone, "note.md"), "utf8")).toBe(
        "phone concurrent edit"
      )
      let review = await session.getSyncMergeStatus()
      expect(review.state).toBe("merging")
      if (review.state !== "merging") throw new Error("Expected desktop review")
      const paths = await session.listSyncMergePaths(review.stateToken)
      expect(paths.items.some((item) => item.path === "note.md")).toBe(true)
      expect(await mobile.getMergeStatus()).toEqual({ state: "none" })
      // Editing on the phone while waiting must remain a descendant of its
      // uploaded head and reach the desktop after the first review completes.
      await fs.writeFile(
        path.join(phone, "waiting.md"),
        "written while waiting"
      )
      await mobile.addAll()
      await mobile.commit("edit while desktop is reviewing")
      await mobile.push({ remote: "eidos-incoming", branch: "main" })
      expect((await call("/sync", token, { incoming: true })).value.state).toBe(
        "needs_review"
      )
      review = await session.writeSyncMergeText(
        review.stateToken,
        "note.md",
        "reviewed on desktop"
      )
      if (review.state !== "merging") throw new Error("Expected staged review")
      await session.continueSyncMerge(
        review.stateToken,
        "Review phone and desktop changes"
      )
      expect((await call("/sync", token, { incoming: true })).value.state).toBe(
        "ready"
      )
      await mobile.fetch({ remote: "eidos-peer", branch: "main" })
      const continuation = await mobile.planMerge({
        revision: "eidos-peer/main",
      })
      expect(continuation.kind).toBe("fast_forward")
      await mobile.applyMerge({
        revision: "eidos-peer/main",
        planToken: continuation.plan_token,
      })
      expect(await fs.readFile(path.join(phone, "note.md"), "utf8")).toBe(
        "reviewed on desktop"
      )
      expect(await fs.readFile(path.join(root, "waiting.md"), "utf8")).toBe(
        "written while waiting"
      )
      expect(await fs.readFile(path.join(phone, "waiting.md"), "utf8")).toBe(
        "written while waiting"
      )
      expect(secondPeer.ownsSession(secondSession)).toBe(true)
      expect(secondPeer.ownsSession(session)).toBe(false)
      await secondSession.close()
      const remaining = await call("/spaces", token)
      expect(remaining.value.spaces).not.toEqual(
        expect.arrayContaining([
          expect.objectContaining({ id: secondSession.canonical.id }),
        ])
      )
      expect(
        (await call("/sync", token, {}, new URL(secondData.url))).status
      ).toBe(409)
      await expect(secondPeer.start()).rejects.toThrow(
        "Reopen this Space, then turn on LAN sync."
      )
      const localized = new PeerService(
        secondSession,
        path.join(directory, "state"),
        undefined,
        (message) => translateEidosLite("zh", message)
      )
      await expect(localized.start()).rejects.toThrow("请重新打开此 Space")
      await localized.close()
      await peer.revoke(paired.value.deviceId)
      expect((await call("/sync", token)).status).toBe(401)
      expect(
        (await call("/spaces", token, {}, new URL(secondData.url))).status
      ).toBe(401)
    } finally {
      await mobile?.close()
      for (const socket of sockets) socket.destroy()
      if (proxy)
        await new Promise<void>((resolve) => proxy!.close(() => resolve()))
      await peer.close()
      await secondPeer?.close()
      await secondSession?.close()
      await session.close()
      await fs.rm(directory, { recursive: true, force: true })
    }
  }, 120_000)

  it("skips redundant export-v2 pushes when desktop HEAD is unchanged and exports new commits", async () => {
    const directory = await fs.mkdtemp(
      path.join(os.tmpdir(), "eidos-peer-cache-")
    )
    const root = path.join(directory, "desktop")
    const state = path.join(directory, "state")
    await fs.mkdir(root)
    await fs.writeFile(path.join(root, "note.md"), "initial")
    const graft = new GraftClient({
      sdkTransport: new GraftInProcessTransport(),
    })
    const transferSpy = vi.spyOn(graft, "transferPeer")
    const session = await SpaceSession.create(root, state, { graft })
    vi.spyOn(session.runtimePool, "validatePaths").mockResolvedValue(undefined)
    const peer = new PeerService(session, state)
    try {
      await session.enableVersioning()
      const invitation = await peer.start()
      const data = JSON.parse(
        Buffer.from(
          invitation.invitation!.replace("eidos-peer:", ""),
          "base64url"
        ).toString()
      ) as { url: string; ticket: string }
      const identity = JSON.parse(
        await fs.readFile(
          path.join(state, "peer-sync/device/identity.json"),
          "utf8"
        )
      ) as { cert: string }
      const call = (route: string, token: string, body = {}) =>
        new Promise<{ status: number; value: Record<string, unknown> }>(
          (resolve, reject) => {
            const request = https.request(
              new URL(route, data.url),
              {
                method: "POST",
                ca: identity.cert,
                checkServerIdentity: () => undefined,
                headers: {
                  Authorization: `Bearer ${token}`,
                  "Content-Type": "application/json",
                },
              },
              (response) => {
                let text = ""
                response.on("data", (chunk) => (text += chunk))
                response.on("end", () =>
                  resolve({
                    status: response.statusCode!,
                    value: JSON.parse(text),
                  })
                )
              }
            )
            request.on("error", reject)
            request.end(JSON.stringify(body))
          }
        )
      await call("/pair", data.ticket, { name: "CachePhone" })
      await peer.approve(true)
      const token = String((await call("/pair", data.ticket)).value.token)

      const firstSync = await call("/sync", token, { incoming: false })
      expect(firstSync.status).toBe(200)
      const pushesAfterFirst = transferSpy.mock.calls.filter(
        ([, op]) => op === "push"
      ).length
      expect(pushesAfterFirst).toBe(1)

      // Repeated /updates and /sync with no desktop change should not push again.
      const updates1 = await call("/updates", token)
      const sync2 = await call("/sync", token, { incoming: false })
      expect(updates1.value.head).toBe(firstSync.value.head)
      expect(sync2.value.head).toBe(firstSync.value.head)
      expect(
        transferSpy.mock.calls.filter(([, op]) => op === "push").length
      ).toBe(1)

      await fs.writeFile(path.join(root, "note.md"), "updated")
      await session.createCheckpoint("second commit")
      const newHead = (await graft.status(root)).currentHead
      const updates2 = await call("/updates", token)
      expect(updates2.value.head).toBe(newHead)
      const sync3 = await call("/sync", token, { incoming: false })
      expect(sync3.value.head).toBe(newHead)
      expect(
        transferSpy.mock.calls.filter(([, op]) => op === "push").length
      ).toBe(2)
    } finally {
      await peer.close()
      await session.close()
      await fs.rm(directory, { recursive: true, force: true })
    }
  }, 60_000)

  it("reuses pooled TLS connections through an 8-slot proxy without stalling across multi-file sync", async () => {
    const directory = await fs.mkdtemp(
      path.join(os.tmpdir(), "eidos-peer-pool-")
    )
    const root = path.join(directory, "desktop")
    const phone = path.join(directory, "phone")
    const state = path.join(directory, "state")
    await Promise.all([fs.mkdir(root), fs.mkdir(phone)])
    const { DatabaseSync } = await import("node:sqlite")
    for (let i = 0; i < 4; i++) {
      const db = new DatabaseSync(path.join(root, `db-${i}.eidos`))
      db.exec(
        `CREATE TABLE t (id INTEGER PRIMARY KEY, body TEXT); INSERT INTO t VALUES (1, 'row-${i}')`
      )
      db.close()
    }
    for (let i = 0; i < 8; i++) {
      await fs.writeFile(path.join(root, `doc-${i}.md`), `content ${i}\n`)
    }
    const graft = new GraftClient({
      sdkTransport: new GraftInProcessTransport(),
    })
    const session = await SpaceSession.create(root, state, { graft })
    vi.spyOn(session.runtimePool, "validatePaths").mockResolvedValue(undefined)
    const peer = new PeerService(session, state)
    let mobile: RepositorySession | undefined
    let proxy: net.Server | undefined
    const sockets = new Set<net.Socket>()
    let tlsConnections = 0
    let httpRequests = 0
    try {
      await session.enableVersioning()
      const invitation = await peer.start()
      const data = JSON.parse(
        Buffer.from(
          invitation.invitation!.replace("eidos-peer:", ""),
          "base64url"
        ).toString()
      ) as { url: string; ticket: string }
      const url = new URL(data.url)
      const identity = JSON.parse(
        await fs.readFile(
          path.join(state, "peer-sync/device/identity.json"),
          "utf8"
        )
      ) as { cert: string }
      const origHandle = peer["handle"].bind(peer)
      peer["tls"]!.removeAllListeners("request")
      peer["tls"]!.on("request", (req, res) => {
        httpRequests += 1
        void origHandle(req, res).catch(() => {})
      })
      peer["tls"]!.on("secureConnection", () => {
        tlsConnections += 1
      })
      const call = (route: string, token: string, body = {}) =>
        new Promise<{ status: number; value: Record<string, unknown> }>(
          (resolve, reject) => {
            const request = https.request(
              new URL(route, url),
              {
                method: "POST",
                ca: identity.cert,
                checkServerIdentity: () => undefined,
                headers: {
                  Authorization: `Bearer ${token}`,
                  "Content-Type": "application/json",
                },
              },
              (response) => {
                let text = ""
                response.on("data", (chunk) => (text += chunk))
                response.on("end", () =>
                  resolve({
                    status: response.statusCode!,
                    value: JSON.parse(text),
                  })
                )
              }
            )
            request.on("error", reject)
            request.end(JSON.stringify(body))
          }
        )
      await call("/pair", data.ticket, { name: "PoolPhone" })
      await peer.approve(true)
      const token = String((await call("/pair", data.ticket)).value.token)

      let activeSlots = 0
      const waiters: (() => void)[] = []
      const acquire = () =>
        activeSlots < 8
          ? (activeSlots++, Promise.resolve())
          : new Promise<void>((r) =>
              waiters.push(() => {
                activeSlots++
                r()
              })
            )
      const release = () => {
        activeSlots--
        waiters.shift()?.()
      }
      proxy = net.createServer(async (local) => {
        await acquire()
        const remote = tls.connect(
          {
            host: url.hostname,
            port: Number(url.port),
            ca: identity.cert,
            checkServerIdentity: () => undefined,
          },
          () => {
            local.pipe(remote)
            remote.pipe(local)
          }
        )
        sockets.add(local)
        sockets.add(remote)
        let released = false
        const done = () => {
          if (released) return
          released = true
          local.destroy()
          remote.destroy()
          release()
        }
        local.on("error", done)
        local.on("close", done)
        remote.on("error", done)
        remote.on("close", done)
      })
      await new Promise<void>((resolve) =>
        proxy!.listen(0, "127.0.0.1", resolve)
      )
      const remoteUrl = `graft+http://127.0.0.1:${(proxy.address() as net.AddressInfo).port}/peer/space`
      mobile = await RepositorySession.open(phone)
      await mobile.init()
      await mobile.configureRemote({
        name: "eidos-peer",
        url: remoteUrl,
        bearerToken: token,
      })
      await mobile.configureRemote({
        name: "eidos-incoming",
        url: remoteUrl.replace("/peer/space", "/peer/incoming"),
        bearerToken: token,
      })
      await call("/sync", token, { incoming: false })
      tlsConnections = 0
      httpRequests = 0
      await mobile.fetch({ remote: "eidos-peer", branch: "main" })
      const plan = await mobile.planMerge({ revision: "eidos-peer/main" })
      await mobile.applyMerge({
        revision: "eidos-peer/main",
        planToken: plan.plan_token,
      })
      // Write and push multiple rounds from mobile to verify HEAD probes + uploads do not stall.
      for (let round = 0; round < 3; round++) {
        await fs.writeFile(
          path.join(phone, `p-${round}.md`),
          `round ${round}\n`
        )
        await mobile.addAll()
        await mobile.commit(`round ${round}`)
        await mobile.push({ remote: "eidos-incoming", branch: "main" })
      }
      expect(httpRequests).toBeGreaterThanOrEqual(15)
      expect(tlsConnections).toBeLessThan(httpRequests)
    } finally {
      await mobile?.close()
      for (const socket of sockets) socket.destroy()
      if (proxy)
        await new Promise<void>((resolve) => proxy!.close(() => resolve()))
      await peer.close()
      await session.close()
      await fs.rm(directory, { recursive: true, force: true })
    }
  }, 60_000)

  it("seeds incoming remote head from reviewed history so first mobile push skips full re-upload", async () => {
    const directory = await fs.mkdtemp(
      path.join(os.tmpdir(), "eidos-peer-incoming-seed-")
    )
    const root = path.join(directory, "desktop")
    const phone = path.join(directory, "phone")
    const state = path.join(directory, "state")
    await Promise.all([fs.mkdir(root), fs.mkdir(phone)])
    const { DatabaseSync } = await import("node:sqlite")
    for (let i = 0; i < 3; i++) {
      const db = new DatabaseSync(path.join(root, `db-${i}.eidos`))
      db.exec(
        `CREATE TABLE t (id INTEGER PRIMARY KEY, body TEXT); INSERT INTO t VALUES (1, 'row-${i}')`
      )
      db.close()
    }
    const graft = new GraftClient({
      sdkTransport: new GraftInProcessTransport(),
    })
    const session = await SpaceSession.create(root, state, { graft })
    vi.spyOn(session.runtimePool, "validatePaths").mockResolvedValue(undefined)
    const peer = new PeerService(session, state)
    let mobile: RepositorySession | undefined
    let httpRequests = 0
    try {
      await session.enableVersioning()
      const invitation = await peer.start()
      const data = JSON.parse(
        Buffer.from(
          invitation.invitation!.replace("eidos-peer:", ""),
          "base64url"
        ).toString()
      ) as { url: string; ticket: string }
      const identity = JSON.parse(
        await fs.readFile(
          path.join(state, "peer-sync/device/identity.json"),
          "utf8"
        )
      ) as { cert: string }
      const origHandle = peer["handle"].bind(peer)
      peer["tls"]!.removeAllListeners("request")
      peer["tls"]!.on("request", (req, res) => {
        httpRequests += 1
        void origHandle(req, res).catch(() => {})
      })
      const call = (route: string, token: string, body = {}) =>
        new Promise<{ status: number; value: Record<string, unknown> }>(
          (resolve, reject) => {
            const request = https.request(
              new URL(route, data.url),
              {
                method: "POST",
                ca: identity.cert,
                checkServerIdentity: () => undefined,
                headers: {
                  Authorization: `Bearer ${token}`,
                  "Content-Type": "application/json",
                },
              },
              (response) => {
                let text = ""
                response.on("data", (chunk) => (text += chunk))
                response.on("end", () =>
                  resolve({
                    status: response.statusCode!,
                    value: JSON.parse(text),
                  })
                )
              }
            )
            request.on("error", reject)
            request.end(JSON.stringify(body))
          }
        )
      await call("/pair", data.ticket, { name: "SeedPhone" })
      await peer.approve(true)
      const token = String((await call("/pair", data.ticket)).value.token)

      const firstSync = await call("/sync", token, { incoming: false })
      expect(firstSync.status).toBe(200)
      const reviewedHead = String(firstSync.value.head)

      mobile = await RepositorySession.open(phone)
      await mobile.init()
      await mobile.configureRemote({
        name: "eidos-peer",
        url: peer["localUrl"],
        bearerToken: peer["localToken"],
      })
      await mobile.configureRemote({
        name: "eidos-incoming",
        url: peer["localUrl"].replace("/peer/space", "/peer/incoming"),
        bearerToken: token,
      })
      // Note: RepositorySession.push via loopback would bypass TLS request counter,
      // so configure eidos-incoming against data.url only after reading cert; here
      // verify /incoming/seed directly + incremental push count on incoming store.
      const seedRes = await call("/incoming/seed", token, {
        baseHead: reviewedHead,
      })
      expect(seedRes).toEqual({
        status: 200,
        value: { seeded: true, alreadySeeded: false, reason: "seeded" },
      })
      const repeatSeed = await call("/incoming/seed", token, {
        baseHead: reviewedHead,
      })
      expect(repeatSeed).toEqual({
        status: 200,
        value: { seeded: false, alreadySeeded: true, reason: "already_seeded" },
      })

      await mobile.fetch({ remote: "eidos-peer", branch: "main" })
      const plan = await mobile.planMerge({ revision: "eidos-peer/main" })
      await mobile.applyMerge({
        revision: "eidos-peer/main",
        planToken: plan.plan_token,
      })
      let loopbackRequests = 0
      const origLoopback = peer["loopback"]!.listeners("request")[0] as (
        req: unknown,
        res: unknown
      ) => void
      peer["loopback"]!.removeAllListeners("request")
      peer["loopback"]!.on("request", (req, res) => {
        loopbackRequests += 1
        origLoopback(req, res)
      })
      const incomingStore = peer["incomingStore"](peer.status().devices[0].id)
      // Verify reviewed.sqlite itself has logs, while seeded incoming.sqlite has ZERO own log rows uploaded.
      expect(
        peer["store"]!.list({ prefix: "logs/", limit: 10 }).paths.length
      ).toBeGreaterThan(0)
      await fs.writeFile(path.join(phone, "note.md"), "mobile incremental\n")
      await mobile.addAll()
      await mobile.commit("mobile md")
      loopbackRequests = 0
      await mobile.push({ remote: "eidos-incoming", branch: "main" })
      // With incoming ref seeded, first mobile push sends only ref GET + receive-pack (2-3 requests),
      // never scanning objects/logs/segments across the repository history.
      expect(loopbackRequests).toBeLessThanOrEqual(4)
      expect(incomingStore.head("refs/heads/main")).not.toBeNull()
    } finally {
      await mobile?.close()
      await peer.close()
      await session.close()
      await fs.rm(directory, { recursive: true, force: true })
    }
  }, 60_000)

  it("skips redundant desktop fetch/planMerge on incoming=false /sync after editing a .eidos database", async () => {
    const directory = await fs.mkdtemp(
      path.join(os.tmpdir(), "eidos-peer-desktop-eidos-edit-")
    )
    const root = path.join(directory, "desktop")
    const phone = path.join(directory, "phone")
    const state = path.join(directory, "state")
    await Promise.all([fs.mkdir(root), fs.mkdir(phone)])
    const { DatabaseSync } = await import("node:sqlite")
    const dbPath = path.join(root, "notes.eidos")
    const db = new DatabaseSync(dbPath)
    db.exec(
      "CREATE TABLE rows (id INTEGER PRIMARY KEY, body TEXT); INSERT INTO rows VALUES (1, 'initial');"
    )
    db.close()

    const graft = new GraftClient({
      sdkTransport: new GraftInProcessTransport(),
    })
    const transferSpy = vi.spyOn(graft, "transferPeer")
    const planMergeSpy = vi.spyOn(graft, "planMerge")
    const session = await SpaceSession.create(root, state, { graft })
    vi.spyOn(session.runtimePool, "validatePaths").mockResolvedValue(undefined)
    const peer = new PeerService(session, state)
    let mobile: RepositorySession | undefined
    try {
      await session.enableVersioning()
      const invitation = await peer.start()
      const data = JSON.parse(
        Buffer.from(
          invitation.invitation!.replace("eidos-peer:", ""),
          "base64url"
        ).toString()
      ) as { url: string; ticket: string }
      const identity = JSON.parse(
        await fs.readFile(
          path.join(state, "peer-sync/device/identity.json"),
          "utf8"
        )
      ) as { cert: string }
      const call = (route: string, token: string, body = {}) =>
        new Promise<{ status: number; value: Record<string, unknown> }>(
          (resolve, reject) => {
            const request = https.request(
              new URL(route, data.url),
              {
                method: "POST",
                ca: identity.cert,
                checkServerIdentity: () => undefined,
                headers: {
                  Authorization: `Bearer ${token}`,
                  "Content-Type": "application/json",
                },
              },
              (response) => {
                let text = ""
                response.on("data", (chunk) => (text += chunk))
                response.on("end", () =>
                  resolve({
                    status: response.statusCode!,
                    value: JSON.parse(text),
                  })
                )
              }
            )
            request.on("error", reject)
            request.end(JSON.stringify(body))
          }
        )
      await call("/pair", data.ticket, { name: "EidosPhone" })
      await peer.approve(true)
      const token = String((await call("/pair", data.ticket)).value.token)

      const first = await call("/sync", token, { incoming: false })
      expect(first.status).toBe(200)

      mobile = await RepositorySession.open(phone)
      await mobile.init()
      await mobile.configureRemote({
        name: "eidos-peer",
        url: peer["localUrl"],
        bearerToken: peer["localToken"],
      })
      await mobile.fetch({ remote: "eidos-peer", branch: "main" })
      const plan1 = await mobile.planMerge({ revision: "eidos-peer/main" })
      await mobile.applyMerge({
        revision: "eidos-peer/main",
        planToken: plan1.plan_token,
      })

      // Now edit the .eidos SQLite database on desktop and let mobile tap sync (incoming=false)
      const editedDb = new DatabaseSync(dbPath)
      editedDb.exec("INSERT INTO rows VALUES (2, 'from desktop edit');")
      editedDb.close()

      transferSpy.mockClear()
      planMergeSpy.mockClear()
      const synced = await call("/sync", token, { incoming: false })
      expect(synced.status).toBe(200)
      expect(synced.value.state).toBe("ready")
      expect(
        transferSpy.mock.calls.filter(([, op]) => op === "fetch")
      ).toHaveLength(0)
      expect(
        transferSpy.mock.calls.filter(([, op]) => op === "push")
      ).toHaveLength(1)
      expect(planMergeSpy).not.toHaveBeenCalled()

      await mobile.fetch({ remote: "eidos-peer", branch: "main" })
      const plan2 = await mobile.planMerge({ revision: "eidos-peer/main" })
      expect(plan2.kind).toBe("fast_forward")
      await mobile.applyMerge({
        revision: "eidos-peer/main",
        planToken: plan2.plan_token,
      })

      const phoneDb = new DatabaseSync(path.join(phone, "notes.eidos"), {
        readOnly: true,
      })
      const rows = phoneDb
        .prepare("SELECT id, body FROM rows ORDER BY id")
        .all()
      phoneDb.close()
      expect(rows).toEqual([
        { id: 1, body: "initial" },
        { id: 2, body: "from desktop edit" },
      ])
    } finally {
      await mobile?.close()
      await peer.close()
      await session.close()
      await fs.rm(directory, { recursive: true, force: true })
    }
  }, 60_000)

  it("reports and recovers refs/heads/main rather than current non-main branch HEAD or stale marker files", async () => {
    const directory = await fs.mkdtemp(
      path.join(os.tmpdir(), "eidos-peer-branch-head-")
    )
    const root = path.join(directory, "space")
    const state = path.join(directory, "state")
    const phone = path.join(directory, "phone")
    await fs.mkdir(root, { recursive: true })
    await fs.writeFile(path.join(root, "note.md"), "main commit")

    const graft = new GraftClient({
      sdkTransport: new GraftInProcessTransport(),
    })
    const session = await SpaceSession.create(root, state, { graft })
    let peer = new PeerService(session, state)
    let secondPeer: PeerService | undefined
    let mobile: RepositorySession | undefined
    try {
      await session.enableVersioning()
      const invitation = await peer.start()
      const inviteData = JSON.parse(
        Buffer.from(
          invitation.invitation!.replace("eidos-peer:", ""),
          "base64url"
        ).toString()
      ) as { url: string; ticket: string }
      const identity = JSON.parse(
        await fs.readFile(
          path.join(state, "peer-sync/device/identity.json"),
          "utf8"
        )
      ) as { cert: string }
      const call = (
        route: string,
        token: string,
        body: unknown = {},
        base = inviteData.url
      ) =>
        new Promise<{ status: number; value: Record<string, unknown> }>(
          (resolve, reject) => {
            const request = https.request(
              new URL(route, base),
              {
                method: "POST",
                ca: identity.cert,
                checkServerIdentity: () => undefined,
                headers: {
                  Authorization: `Bearer ${token}`,
                  "Content-Type": "application/json",
                },
              },
              (response) => {
                let text = ""
                response.on("data", (chunk) => (text += chunk))
                response.on("end", () =>
                  resolve({
                    status: response.statusCode!,
                    value: JSON.parse(text),
                  })
                )
              }
            )
            request.on("error", reject)
            request.end(JSON.stringify(body))
          }
        )

      await call("/pair", inviteData.ticket, { name: "Phone" })
      await peer.approve(true)
      const token = String((await call("/pair", inviteData.ticket)).value.token)

      const firstSync = await call("/sync", token, { incoming: false })
      expect(firstSync.status).toBe(200)
      const mainHead = String(firstSync.value.head)
      expect(mainHead).toMatch(/^[a-f0-9]{64}$/)

      // Seed phone from mainHead, then make a phone edit for an incoming sync later.
      mobile = await RepositorySession.open(phone)
      await mobile.init()
      await mobile.configureRemote({
        name: "eidos-peer",
        url: peer["localUrl"],
        bearerToken: peer["localToken"],
      })
      await mobile.fetch({ remote: "eidos-peer", branch: "main" })
      const initPlan = await mobile.planMerge({ revision: "eidos-peer/main" })
      await mobile.applyMerge({
        revision: "eidos-peer/main",
        planToken: initPlan.plan_token,
      })

      // Switch desktop off main to a topic branch with its own commit B and dirty worktree edits.
      await fs.writeFile(
        path.join(root, ".graft/refs/heads/topic-review"),
        `${mainHead}\n`,
        "utf8"
      )
      await fs.writeFile(
        path.join(root, ".graft/HEAD"),
        "ref: refs/heads/topic-review\n",
        "utf8"
      )
      await fs.writeFile(path.join(root, "topic.md"), "unexported branch")
      await graft.stageAll(root)
      const topicHead = (await graft.commit(root, "topic commit")).id
      expect(topicHead).not.toBe(mainHead)
      await fs.writeFile(path.join(root, "topic-dirty.md"), "unsaved draft")

      // Pull-only sync while desktop is on topic branch: must report mainHead
      // without creating a checkpoint on topic-review or modifying main/topic.
      const nonMainSync = await call("/sync", token, { incoming: false })
      expect(nonMainSync.status).toBe(200)
      expect(nonMainSync.value.head).toBe(mainHead)
      expect(
        (
          await fs.readFile(
            path.join(root, ".graft/refs/heads/topic-review"),
            "utf8"
          )
        ).trim()
      ).toBe(topicHead)
      expect(
        (
          await fs.readFile(path.join(root, ".graft/refs/heads/main"), "utf8")
        ).trim()
      ).toBe(mainHead)

      // /incoming/seed must reject unexported topicHead.
      const badSeed = await call("/incoming/seed", token, {
        baseHead: topicHead,
      })
      expect(badSeed.status).toBe(200)
      expect(badSeed.value.seeded).toBe(false)
      expect(badSeed.value.reason).toBe("base_not_exported")

      // Phone makes a real commit ahead of mainHead and uploads to incoming.
      await mobile.configureRemote({
        name: "eidos-incoming",
        url: peer["localUrl"].replace("/peer/space", "/peer/incoming"),
        bearerToken: token,
      })
      await fs.writeFile(path.join(phone, "phone-ahead.md"), "phone update")
      await mobile.addAll()
      await mobile.commit("phone ahead")
      await mobile.push({ remote: "eidos-incoming", branch: "main" })

      // /sync with incoming=true while desktop is on topic-review must fail before
      // checkpoint or merge, leaving both topic-review and main unchanged.
      const nonMainIncomingSync = await call("/sync", token, { incoming: true })
      expect(nonMainIncomingSync.status).toBe(409)
      expect(
        (
          await fs.readFile(
            path.join(root, ".graft/refs/heads/topic-review"),
            "utf8"
          )
        ).trim()
      ).toBe(topicHead)
      expect(
        (
          await fs.readFile(path.join(root, ".graft/refs/heads/main"), "utf8")
        ).trim()
      ).toBe(mainHead)
      await expect(
        fs.access(path.join(root, "phone-ahead.md"))
      ).rejects.toThrow()
      expect(await fs.readFile(path.join(root, "topic-dirty.md"), "utf8")).toBe(
        "unsaved draft"
      )

      // Switch desktop back to main and commit unexported commit C directly via RepositorySession
      // while export-v2 stays at mainHead (A). /incoming/seed must reject unexported B/C and accept A.
      await fs.writeFile(
        path.join(root, ".graft/HEAD"),
        "ref: refs/heads/main\n",
        "utf8"
      )
      await fs.rm(path.join(root, "topic.md"), { force: true })
      await fs.rm(path.join(root, "topic-dirty.md"), { force: true })
      await fs.writeFile(path.join(root, "local-main-only.md"), "not exported")
      await graft.stageAll(root)
      const unexportedMainB = (await graft.commit(root, "local main B")).id
      expect(unexportedMainB).not.toBe(mainHead)
      const secondDeviceId = "test-unexported-seed-device"
      peer["incomingStore"](secondDeviceId)
      const unexportedSeed = await call("/incoming/seed", token, {
        baseHead: unexportedMainB,
      })
      expect(unexportedSeed.status).toBe(200)
      expect(unexportedSeed.value.seeded).toBe(false)
      // This device already pushed to incoming above, so the existing head wins.
      expect(unexportedSeed.value.reason).toBe("already_seeded")
      // Reset incomingStore so A can seed on first call.
      peer["incomingStore"](peer.status().devices[0].id).delete(
        "refs/heads/main"
      )
      const exportedSeed = await call("/incoming/seed", token, {
        baseHead: mainHead,
      })
      expect(exportedSeed.status).toBe(200)
      expect(exportedSeed.value.seeded).toBe(true)

      // Switch off main again with dirty marker file exported-head=topicHead and test restart recovery.
      await fs.writeFile(
        path.join(root, ".graft/HEAD"),
        "ref: refs/heads/topic-review\n",
        "utf8"
      )
      // Corrupt/write a stale exported-head file (simulating crash before marker update),
      // restart PeerService, and verify exportedHead recovers from refs/heads/main.
      const exportDir = peer["exportDirectory"]
      await peer.close()
      await fs.writeFile(
        path.join(exportDir, "exported-head"),
        topicHead,
        "utf8"
      )
      secondPeer = new PeerService(session, state)
      const restartedInvitation = await secondPeer.start(true)
      expect(secondPeer["exportedHead"]).toBe(mainHead)
      const restartedData = JSON.parse(
        Buffer.from(
          restartedInvitation.invitation!.replace("eidos-peer:", ""),
          "base64url"
        ).toString()
      ) as { url: string }
      const restartedUrl = restartedData.url
      const updatesAfterRestart = await call(
        "/updates",
        token,
        {},
        restartedUrl
      )
      expect(updatesAfterRestart.status).toBe(200)
      expect(updatesAfterRestart.value.head).toBeNull()
      const syncAfterRestart = await call(
        "/sync",
        token,
        { incoming: false },
        restartedUrl
      )
      expect(syncAfterRestart.status).toBe(200)
      expect(syncAfterRestart.value.head).toBe(unexportedMainB)
      expect(secondPeer["seeded"]).toBe(true)
      expect(secondPeer["exportedHead"]).toBe(unexportedMainB)
      expect(secondPeer["readExportedMainHead"]()).toBe(unexportedMainB)
      expect(await session.isReviewedCommit(mainHead, unexportedMainB)).toBe(
        true
      )

      // A lagging phone may still name the previously exported ancestor. Once
      // the newer head is exported, seed that reviewed ancestor so the phone
      // uploads only its delta instead of a full history pack.
      secondPeer["incomingStore"](peer.status().devices[0].id).delete(
        "refs/heads/main"
      )
      const ancestorSeed = await call(
        "/incoming/seed",
        token,
        { baseHead: mainHead },
        restartedUrl
      )
      expect(ancestorSeed.status).toBe(200)
      expect(ancestorSeed.value.seeded).toBe(true)
      expect(
        secondPeer["incomingStore"](peer.status().devices[0].id).readText(
          "refs/heads/main"
        )
      ).toBe(`${mainHead}\n`)
    } finally {
      await mobile?.close()
      await secondPeer?.close()
      await peer.close()
      await session.close()
      await fs.rm(directory, { recursive: true, force: true })
    }
  }, 60_000)

  it("enforces Matrix #1 (not_reviewed), #2 (already_seeded), and #14 (unexported & unrelated baseHead)", async () => {
    const directory = await fs.mkdtemp(
      path.join(os.tmpdir(), "eidos-peer-matrix-1-2-14-")
    )
    const root = path.join(directory, "desktop")
    const state = path.join(directory, "state")
    await fs.mkdir(root)
    await fs.writeFile(path.join(root, "note.md"), "initial desktop content\n")

    const graft = new GraftClient({
      sdkTransport: new GraftInProcessTransport(),
    })
    const session = await SpaceSession.create(root, state, { graft })
    vi.spyOn(session.runtimePool, "validatePaths").mockResolvedValue(undefined)
    const peer = new PeerService(session, state)
    try {
      await session.enableVersioning()
      const invitation = await peer.start()
      const data = JSON.parse(
        Buffer.from(
          invitation.invitation!.replace("eidos-peer:", ""),
          "base64url"
        ).toString()
      ) as { url: string; ticket: string }
      const identity = JSON.parse(
        await fs.readFile(
          path.join(state, "peer-sync/device/identity.json"),
          "utf8"
        )
      ) as { cert: string }
      const postJson = (route: string, token: string, body: unknown = {}) =>
        new Promise<{ status: number; value: Record<string, unknown> }>(
          (resolve, reject) => {
            const request = https.request(
              new URL(route, data.url),
              {
                method: "POST",
                ca: identity.cert,
                checkServerIdentity: () => undefined,
                headers: {
                  Authorization: `Bearer ${token}`,
                  "Content-Type": "application/json",
                },
              },
              (response) => {
                let text = ""
                response.on("data", (chunk) => (text += chunk))
                response.on("end", () =>
                  resolve({
                    status: response.statusCode!,
                    value: JSON.parse(text),
                  })
                )
              }
            )
            request.on("error", reject)
            request.end(JSON.stringify(body))
          }
        )

      await postJson("/pair", data.ticket, { name: "MatrixPhone" })
      await peer.approve(true)
      const token = String((await postJson("/pair", data.ticket)).value.token)
      const deviceId = peer.status().devices[0].id
      const incomingStore = peer["incomingStore"](deviceId)
      const initialCommit = (await graft.status(root)).currentHead!
      expect(initialCommit).toMatch(/^[a-f0-9]{64}$/)

      // Matrix #1: Fresh Space before first reviewed export (seeded === false)
      expect(peer["seeded"]).toBe(false)
      const notReviewed = await postJson("/incoming/seed", token, {
        baseHead: initialCommit,
      })
      expect(notReviewed).toEqual({
        status: 200,
        value: {
          seeded: false,
          alreadySeeded: false,
          reason: "not_reviewed",
        },
      })
      expect(incomingStore.head("refs/heads/main")).toBeNull()

      // Perform first reviewed export -> exportedHead = A
      const firstExport = await postJson("/sync", token, { incoming: false })
      expect(firstExport.status).toBe(200)
      const exportedHeadA = String(firstExport.value.head)
      expect(exportedHeadA).toMatch(/^[a-f0-9]{64}$/)

      // Create unexported commit D directly on main (ahead of exportedHeadA)
      await fs.writeFile(path.join(root, "unexported.md"), "unexported D\n")
      await graft.stageAll(root)
      const unexportedCommitD = (await graft.commit(root, "unexported D")).id
      expect(unexportedCommitD).not.toBe(exportedHeadA)

      // Matrix #14: Unexported commit D and unrelated 64-hex commit both rejected
      const unrelatedCommit = "f".repeat(64)
      let publishCalls = 0
      for (const rejectedHead of [unexportedCommitD, unrelatedCommit]) {
        const res = await postJson("/incoming/seed", token, {
          baseHead: rejectedHead,
        })
        expect(res).toEqual({
          status: 200,
          value: {
            seeded: false,
            alreadySeeded: false,
            reason: "base_not_exported",
          },
        })
        if (res.value.seeded === true || res.value.alreadySeeded === true) {
          publishCalls += 1
        }
        expect(incomingStore.head("refs/heads/main")).toBeNull()
      }
      expect(publishCalls).toBe(0)

      // Seed with exportedHeadA succeeds
      const seededRes = await postJson("/incoming/seed", token, {
        baseHead: exportedHeadA,
      })
      expect(seededRes).toEqual({
        status: 200,
        value: { seeded: true, alreadySeeded: false, reason: "seeded" },
      })
      expect(incomingStore.readText("refs/heads/main")?.trim()).toBe(
        exportedHeadA
      )

      // Matrix #2: Repeat /incoming/seed returns already_seeded and leaves ref unchanged
      const repeatSame = await postJson("/incoming/seed", token, {
        baseHead: exportedHeadA,
      })
      expect(repeatSame).toEqual({
        status: 200,
        value: {
          seeded: false,
          alreadySeeded: true,
          reason: "already_seeded",
        },
      })
      const repeatOther = await postJson("/incoming/seed", token, {
        baseHead: unexportedCommitD,
      })
      expect(repeatOther).toEqual({
        status: 200,
        value: {
          seeded: false,
          alreadySeeded: true,
          reason: "already_seeded",
        },
      })
      expect(incomingStore.readText("refs/heads/main")?.trim()).toBe(
        exportedHeadA
      )
    } finally {
      await peer.close()
      await session.close()
      await fs.rm(directory, { recursive: true, force: true })
    }
  }, 60_000)

  it("enforces Matrix #13 (reviewed ancestor A accepted when desktop exported C and even with unexported D on main, merging .eidos rows)", async () => {
    const directory = await fs.mkdtemp(
      path.join(os.tmpdir(), "eidos-peer-matrix-13-")
    )
    const root = path.join(directory, "desktop")
    const phone = path.join(directory, "phone")
    const state = path.join(directory, "state")
    await Promise.all([fs.mkdir(root), fs.mkdir(phone)])

    const { DatabaseSync } = await import("node:sqlite")
    const desktopDbPath = path.join(root, "notes.eidos")
    const phoneDbPath = path.join(phone, "notes.eidos")
    const initDb = new DatabaseSync(desktopDbPath)
    initDb.exec(
      "CREATE TABLE rows (id INTEGER PRIMARY KEY, body TEXT); INSERT INTO rows VALUES (1, 'initial');"
    )
    initDb.close()

    const graft = new GraftClient({
      sdkTransport: new GraftInProcessTransport(),
    })
    const session = await SpaceSession.create(root, state, { graft })
    vi.spyOn(session.runtimePool, "validatePaths").mockResolvedValue(undefined)
    vi.spyOn(session.runtimePool, "inspectMergeTables").mockResolvedValue([
      "rows",
    ])
    const peer = new PeerService(session, state)
    let mobile: RepositorySession | undefined
    try {
      await session.enableVersioning()
      const inv1 = await peer.start()
      const data1 = JSON.parse(
        Buffer.from(
          inv1.invitation!.replace("eidos-peer:", ""),
          "base64url"
        ).toString()
      ) as { url: string; ticket: string }
      const identity = JSON.parse(
        await fs.readFile(
          path.join(state, "peer-sync/device/identity.json"),
          "utf8"
        )
      ) as { cert: string }
      const postJson = (route: string, token: string, body: unknown = {}) =>
        new Promise<{ status: number; value: Record<string, unknown> }>(
          (resolve, reject) => {
            const request = https.request(
              new URL(route, data1.url),
              {
                method: "POST",
                ca: identity.cert,
                checkServerIdentity: () => undefined,
                headers: {
                  Authorization: `Bearer ${token}`,
                  "Content-Type": "application/json",
                },
              },
              (response) => {
                let text = ""
                response.on("data", (chunk) => (text += chunk))
                response.on("end", () =>
                  resolve({
                    status: response.statusCode!,
                    value: JSON.parse(text),
                  })
                )
              }
            )
            request.on("error", reject)
            request.end(JSON.stringify(body))
          }
        )

      // Pair Device 1
      await postJson("/pair", data1.ticket, { name: "AncestorPhone1" })
      await peer.approve(true)
      const token1 = String((await postJson("/pair", data1.ticket)).value.token)

      // Export commit A
      const exportA = await postJson("/sync", token1, { incoming: false })
      expect(exportA.status).toBe(200)
      const commitA = String(exportA.value.head)
      expect(commitA).toMatch(/^[a-f0-9]{64}$/)

      // Clone commit A to phone (no incoming ref yet)
      mobile = await RepositorySession.open(phone)
      await mobile.init()
      await mobile.configureRemote({
        name: "eidos-peer",
        url: peer["localUrl"],
        bearerToken: peer["localToken"],
      })
      await mobile.configureRemote({
        name: "eidos-incoming",
        url: peer["localUrl"].replace("/peer/space", "/peer/incoming"),
        bearerToken: token1,
      })
      await mobile.fetch({ remote: "eidos-peer", branch: "main" })
      const initPlan = await mobile.planMerge({ revision: "eidos-peer/main" })
      await mobile.applyMerge({
        revision: "eidos-peer/main",
        planToken: initPlan.plan_token,
      })
      expect(
        peer["incomingStore"](peer.status().devices[0].id).head(
          "refs/heads/main"
        )
      ).toBeNull()

      // Phone adds row B and commits
      const pDb = new DatabaseSync(phoneDbPath)
      pDb.exec("INSERT INTO rows VALUES (2, 'phone-row-B');")
      pDb.close()
      await mobile.addAll()
      await mobile.commit("phone adds row B")

      // Desktop adds non-conflicting row C and exports C
      const dDb = new DatabaseSync(desktopDbPath)
      dDb.exec("INSERT INTO rows VALUES (3, 'desktop-row-C');")
      dDb.close()
      const exportC = await postJson("/sync", token1, { incoming: false })
      expect(exportC.status).toBe(200)
      const commitC = String(exportC.value.head)
      expect(commitC).not.toBe(commitA)

      // Phone calls /incoming/seed with reviewed ancestor A while desktop exported C
      const seedRes = await postJson("/incoming/seed", token1, {
        baseHead: commitA,
      })
      expect(seedRes).toEqual({
        status: 200,
        value: { seeded: true, alreadySeeded: false, reason: "seeded" },
      })

      // Phone pushes to eidos-incoming, calls /sync { incoming: true }, fetches & fast-forwards
      await mobile.push({ remote: "eidos-incoming", branch: "main" })
      const syncMerge = await postJson("/sync", token1, { incoming: true })
      expect(syncMerge).toMatchObject({
        status: 200,
        value: { state: "ready" },
      })
      const mergedHead = String(syncMerge.value.head)
      expect(mergedHead).toMatch(/^[a-f0-9]{64}$/)

      await mobile.fetch({ remote: "eidos-peer", branch: "main" })
      const ffPlan = await mobile.planMerge({ revision: "eidos-peer/main" })
      expect(ffPlan.kind).toBe("fast_forward")
      await mobile.applyMerge({
        revision: "eidos-peer/main",
        planToken: ffPlan.plan_token,
      })
      const phoneMainHead = (
        await fs.readFile(path.join(phone, ".graft/refs/heads/main"), "utf8")
      ).trim()
      expect(phoneMainHead).toBe(mergedHead)

      // Verify BOTH desktop and phone .eidos DBs contain all expected rows
      const expectedRows = [
        { id: 1, body: "initial" },
        { id: 2, body: "phone-row-B" },
        { id: 3, body: "desktop-row-C" },
      ]
      const readRows = (dbFile: string) => {
        const db = new DatabaseSync(dbFile, { readOnly: true })
        try {
          return db.prepare("SELECT id, body FROM rows ORDER BY id").all()
        } finally {
          db.close()
        }
      }
      expect(readRows(desktopDbPath)).toEqual(expectedRows)
      expect(readRows(phoneDbPath)).toEqual(expectedRows)

      // Now desktop commits unexported commit D on main while exportedHead stays at mergedHead
      await fs.writeFile(path.join(root, "unexported-d.md"), "unexported D\n")
      await graft.stageAll(root)
      const unexportedD = (await graft.commit(root, "unexported D")).id
      expect(unexportedD).not.toBe(mergedHead)
      expect(peer["readExportedMainHead"]()).toBe(mergedHead)

      // Pair Device 2 (no incoming ref) to verify ancestor A is still accepted via graft.isAncestor
      // while unexported D is rejected
      const inv2 = await peer.start()
      const data2 = JSON.parse(
        Buffer.from(
          inv2.invitation!.replace("eidos-peer:", ""),
          "base64url"
        ).toString()
      ) as { url: string; ticket: string }
      await postJson("/pair", data2.ticket, { name: "AncestorPhone2" })
      await peer.approve(true)
      const token2 = String((await postJson("/pair", data2.ticket)).value.token)

      expect(
        await postJson("/incoming/seed", token2, { baseHead: unexportedD })
      ).toEqual({
        status: 200,
        value: {
          seeded: false,
          alreadySeeded: false,
          reason: "base_not_exported",
        },
      })
      expect(
        await postJson("/incoming/seed", token2, { baseHead: commitA })
      ).toEqual({
        status: 200,
        value: { seeded: true, alreadySeeded: false, reason: "seeded" },
      })
    } finally {
      await mobile?.close()
      await peer.close()
      await session.close()
      await fs.rm(directory, { recursive: true, force: true })
    }
  }, 60_000)

  it("enforces Matrix #15 (4-round consecutive row additions in detailed & simulated 0.45 bare modes) and Matrix #3/#4", async () => {
    const { DatabaseSync } = await import("node:sqlite")

    type RoundMetrics = {
      round: number
      durationMs: number
      rawRefGets: number
    }

    const runScenario = async (mode: "detailed" | "bare-045") => {
      const directory = await fs.mkdtemp(
        path.join(os.tmpdir(), `eidos-peer-matrix-15-${mode}-`)
      )
      const root = path.join(directory, "desktop")
      const phone = path.join(directory, "phone")
      const state = path.join(directory, "state")
      await Promise.all([fs.mkdir(root), fs.mkdir(phone)])

      const desktopDbPath = path.join(root, "notes.eidos")
      const phoneDbPath = path.join(phone, "notes.eidos")
      const initDb = new DatabaseSync(desktopDbPath)
      initDb.exec(
        "CREATE TABLE rows (id INTEGER PRIMARY KEY, body TEXT); INSERT INTO rows VALUES (1, 'initial');"
      )
      initDb.close()

      const graft = new GraftClient({
        sdkTransport: new GraftInProcessTransport(),
      })
      const session = await SpaceSession.create(root, state, { graft })
      vi.spyOn(session.runtimePool, "validatePaths").mockResolvedValue(
        undefined
      )
      const peer = new PeerService(session, state)
      let mobile: RepositorySession | undefined
      let proxyServer: https.Server | undefined
      try {
        await session.enableVersioning()
        const invitation = await peer.start()
        const data = JSON.parse(
          Buffer.from(
            invitation.invitation!.replace("eidos-peer:", ""),
            "base64url"
          ).toString()
        ) as { url: string; ticket: string }
        const identity = JSON.parse(
          await fs.readFile(
            path.join(state, "peer-sync/device/identity.json"),
            "utf8"
          )
        ) as { cert: string; private: string }

        let rawRefGetCount = 0
        proxyServer = https.createServer(
          { cert: identity.cert, key: identity.private },
          (req, res) => {
            const reqUrl = new URL(req.url ?? "/", data.url)
            if (
              req.method === "GET" &&
              reqUrl.pathname === "/peer/incoming/raw/refs/heads/main"
            ) {
              rawRefGetCount += 1
            }
            const chunks: Buffer[] = []
            req.on("data", (chunk: Buffer) => chunks.push(chunk))
            req.on("end", () => {
              const upstream = https.request(
                new URL(req.url ?? "/", data.url),
                {
                  method: req.method,
                  ca: identity.cert,
                  checkServerIdentity: () => undefined,
                  headers: {
                    ...req.headers,
                    host: new URL(data.url).host,
                  },
                },
                (upRes) => {
                  const resChunks: Buffer[] = []
                  upRes.on("data", (chunk: Buffer) => resChunks.push(chunk))
                  upRes.on("end", () => {
                    let bodyBuf = Buffer.concat(resChunks)
                    const headers = { ...upRes.headers }
                    if (
                      mode === "bare-045" &&
                      req.method === "POST" &&
                      reqUrl.pathname === "/incoming/seed" &&
                      upRes.statusCode === 200
                    ) {
                      const parsed = JSON.parse(
                        bodyBuf.toString("utf8")
                      ) as Record<string, unknown>
                      if (parsed.seeded === false) {
                        bodyBuf = Buffer.from(
                          JSON.stringify({ seeded: false }),
                          "utf8"
                        )
                        delete headers["transfer-encoding"]
                        headers["content-length"] = String(bodyBuf.byteLength)
                      }
                    }
                    res.writeHead(upRes.statusCode ?? 500, headers)
                    res.end(bodyBuf)
                  })
                }
              )
              upstream.on("error", (err) => {
                res.writeHead(502)
                res.end(String(err))
              })
              upstream.end(Buffer.concat(chunks))
            })
          }
        )
        await new Promise<void>((resolve) =>
          proxyServer!.listen(0, "127.0.0.1", resolve)
        )
        const proxyAddr = proxyServer.address() as net.AddressInfo
        const proxyUrl = `https://127.0.0.1:${proxyAddr.port}`

        const requestProxy = (
          method: "GET" | "POST",
          route: string,
          token: string,
          body?: unknown
        ) =>
          new Promise<{ status: number; text: string }>((resolve, reject) => {
            const payload =
              body === undefined ? undefined : JSON.stringify(body)
            const request = https.request(
              new URL(route, proxyUrl),
              {
                method,
                ca: identity.cert,
                checkServerIdentity: () => undefined,
                headers: {
                  Authorization: `Bearer ${token}`,
                  ...(method === "GET" ? { "Graft-Protocol": "1" } : {}),
                  ...(payload !== undefined
                    ? { "Content-Type": "application/json" }
                    : {}),
                },
              },
              (response) => {
                let text = ""
                response.on("data", (chunk) => (text += chunk))
                response.on("end", () =>
                  resolve({ status: response.statusCode!, text })
                )
              }
            )
            request.on("error", reject)
            request.end(payload)
          })

        const postJson = async (
          route: string,
          token: string,
          body: unknown = {}
        ) => {
          const res = await requestProxy("POST", route, token, body)
          return {
            status: res.status,
            value: JSON.parse(res.text) as Record<string, unknown>,
          }
        }

        // Mobile client seed decision matching detailed + Lite 0.45 bare fallback
        const ensureIncomingSeeded = async (
          token: string,
          baseHead: string
        ): Promise<{ allowed: boolean; probedRawRef: boolean }> => {
          const res = await postJson("/incoming/seed", token, { baseHead })
          expect(res.status).toBe(200)
          if (
            res.value.seeded === true ||
            res.value.alreadySeeded === true ||
            res.value.reason === "already_seeded"
          ) {
            return { allowed: true, probedRawRef: false }
          }
          if (typeof res.value.reason === "string") {
            return { allowed: false, probedRawRef: false }
          }
          // Bare { seeded: false } (Lite 0.45): 1 read-only GET probe
          const probe = await requestProxy(
            "GET",
            "/peer/incoming/raw/refs/heads/main",
            token
          )
          const validRef =
            probe.status === 200 && /^[a-f0-9]{64}$/.test(probe.text.trim())
          return { allowed: validRef, probedRawRef: true }
        }

        await postJson("/pair", data.ticket, { name: `Phone-${mode}` })
        await peer.approve(true)
        const token = String((await postJson("/pair", data.ticket)).value.token)

        const firstExport = await postJson("/sync", token, { incoming: false })
        expect(firstExport.status).toBe(200)
        let lastSyncedHead = String(firstExport.value.head)

        // Matrix #4 in bare-045 mode: before incoming ref exists, bare false + 404 refuses publish
        if (mode === "bare-045") {
          const beforeProbe = rawRefGetCount
          const m4 = await ensureIncomingSeeded(token, "e".repeat(64))
          expect(m4).toEqual({ allowed: false, probedRawRef: true })
          expect(rawRefGetCount - beforeProbe).toBe(1)
          expect(
            peer["incomingStore"](peer.status().devices[0].id).head(
              "refs/heads/main"
            )
          ).toBeNull()
        }

        mobile = await RepositorySession.open(phone)
        await mobile.init()
        await mobile.configureRemote({
          name: "eidos-peer",
          url: peer["localUrl"],
          bearerToken: peer["localToken"],
        })
        await mobile.configureRemote({
          name: "eidos-incoming",
          url: peer["localUrl"].replace("/peer/space", "/peer/incoming"),
          bearerToken: token,
        })
        await mobile.fetch({ remote: "eidos-peer", branch: "main" })
        const initPlan = await mobile.planMerge({ revision: "eidos-peer/main" })
        await mobile.applyMerge({
          revision: "eidos-peer/main",
          planToken: initPlan.plan_token,
        })

        const metrics: RoundMetrics[] = []
        for (let round = 1; round <= 4; round += 1) {
          const roundStart = performance.now()
          const getsBefore = rawRefGetCount

          // Insert 1 new row on phone and commit
          const pDb = new DatabaseSync(phoneDbPath)
          pDb.exec(
            `INSERT INTO rows VALUES (${round + 1}, 'round-${round}-${mode}');`
          )
          pDb.close()
          await mobile.addAll()
          await mobile.commit(`round ${round}`)

          // Seed -> publish -> /sync -> fetch -> fast-forward
          const seedDecision = await ensureIncomingSeeded(token, lastSyncedHead)
          expect(seedDecision.allowed).toBe(true)
          await mobile.push({ remote: "eidos-incoming", branch: "main" })
          const syncRes = await postJson("/sync", token, { incoming: true })
          expect(syncRes.status).toBe(200)
          expect(syncRes.value.state).toBe("ready")
          lastSyncedHead = String(syncRes.value.head)

          await mobile.fetch({ remote: "eidos-peer", branch: "main" })
          const plan = await mobile.planMerge({ revision: "eidos-peer/main" })
          if (plan.kind !== "up_to_date") {
            expect(plan.kind).toBe("fast_forward")
            await mobile.applyMerge({
              revision: "eidos-peer/main",
              planToken: plan.plan_token,
            })
          }

          // Immediate second no-op sync
          const noopSync = await postJson("/sync", token, { incoming: false })
          expect(noopSync.status).toBe(200)
          expect(noopSync.value.head).toBe(lastSyncedHead)
          await mobile.fetch({ remote: "eidos-peer", branch: "main" })
          const noopPlan = await mobile.planMerge({
            revision: "eidos-peer/main",
          })
          expect(noopPlan.kind).toBe("up_to_date")

          metrics.push({
            round,
            durationMs: Math.round(performance.now() - roundStart),
            rawRefGets: rawRefGetCount - getsBefore,
          })
        }

        // Verify Matrix #3 explicitly in bare-045 mode: bare false + 200 existing ref -> proceeds
        if (mode === "bare-045") {
          const beforeM3 = rawRefGetCount
          const m3 = await ensureIncomingSeeded(token, lastSyncedHead)
          expect(m3).toEqual({ allowed: true, probedRawRef: true })
          expect(rawRefGetCount - beforeM3).toBe(1)
        }

        const expectedRows = [
          { id: 1, body: "initial" },
          { id: 2, body: `round-1-${mode}` },
          { id: 3, body: `round-2-${mode}` },
          { id: 4, body: `round-3-${mode}` },
          { id: 5, body: `round-4-${mode}` },
        ]
        const readRows = (dbFile: string) => {
          const db = new DatabaseSync(dbFile, { readOnly: true })
          try {
            return db.prepare("SELECT id, body FROM rows ORDER BY id").all()
          } finally {
            db.close()
          }
        }
        expect(readRows(desktopDbPath)).toEqual(expectedRows)
        expect(readRows(phoneDbPath)).toEqual(expectedRows)

        return metrics
      } finally {
        await new Promise<void>((resolve) =>
          proxyServer ? proxyServer.close(() => resolve()) : resolve()
        )
        await mobile?.close()
        await peer.close()
        await session.close()
        await fs.rm(directory, { recursive: true, force: true })
      }
    }

    const detailedMetrics = await runScenario("detailed")
    expect(detailedMetrics.map((m) => m.rawRefGets)).toEqual([0, 0, 0, 0])
    expect(detailedMetrics.every((m) => m.durationMs >= 0)).toBe(true)

    const bareMetrics = await runScenario("bare-045")
    expect(bareMetrics.map((m) => m.rawRefGets)).toEqual([0, 1, 1, 1])
    expect(bareMetrics.every((m) => m.durationMs >= 0)).toBe(true)
  }, 120_000)

  it("enforces Matrix #16 (two devices same Space, concurrent seed retries, isolation, auth failure, and disconnect)", async () => {
    const directory = await fs.mkdtemp(
      path.join(os.tmpdir(), "eidos-peer-matrix-16-")
    )
    const root = path.join(directory, "desktop")
    const state = path.join(directory, "state")
    await fs.mkdir(root)
    await fs.writeFile(path.join(root, "note.md"), "commit A\n")

    const graft = new GraftClient({
      sdkTransport: new GraftInProcessTransport(),
    })
    const session = await SpaceSession.create(root, state, { graft })
    vi.spyOn(session.runtimePool, "validatePaths").mockResolvedValue(undefined)
    const peer = new PeerService(session, state)
    try {
      await session.enableVersioning()
      const firstInvite = await peer.start()
      const firstData = JSON.parse(
        Buffer.from(
          firstInvite.invitation!.replace("eidos-peer:", ""),
          "base64url"
        ).toString()
      ) as { url: string; ticket: string }
      const identity = JSON.parse(
        await fs.readFile(
          path.join(state, "peer-sync/device/identity.json"),
          "utf8"
        )
      ) as { cert: string }

      const requestTls = (
        method: "GET" | "POST",
        route: string,
        token: string,
        body?: unknown
      ) =>
        new Promise<{ status: number; text: string }>((resolve, reject) => {
          const payload = body === undefined ? undefined : JSON.stringify(body)
          const request = https.request(
            new URL(route, firstData.url),
            {
              method,
              ca: identity.cert,
              checkServerIdentity: () => undefined,
              headers: {
                Authorization: `Bearer ${token}`,
                ...(method === "GET" ? { "Graft-Protocol": "1" } : {}),
                ...(payload !== undefined
                  ? { "Content-Type": "application/json" }
                  : {}),
              },
            },
            (response) => {
              let text = ""
              response.on("data", (chunk) => (text += chunk))
              response.on("end", () =>
                resolve({ status: response.statusCode!, text })
              )
            }
          )
          request.on("error", reject)
          request.end(payload)
        })

      const postJson = async (
        route: string,
        token: string,
        body: unknown = {}
      ) => {
        const res = await requestTls("POST", route, token, body)
        return {
          status: res.status,
          value: JSON.parse(res.text) as Record<string, unknown>,
        }
      }

      const pair = async (name: string, ticket: string) => {
        await postJson("/pair", ticket, { name })
        await peer.approve(true)
        const paired = await postJson("/pair", ticket)
        return {
          token: String(paired.value.token),
          deviceId: String(paired.value.deviceId),
        }
      }

      // Pair Device 1, Device 2, and Device 3 (which will be revoked)
      const dev1 = await pair("Device-1", firstData.ticket)
      const inv2 = await peer.start()
      const data2 = JSON.parse(
        Buffer.from(
          inv2.invitation!.replace("eidos-peer:", ""),
          "base64url"
        ).toString()
      ) as { ticket: string }
      const dev2 = await pair("Device-2", data2.ticket)
      const inv3 = await peer.start()
      const data3 = JSON.parse(
        Buffer.from(
          inv3.invitation!.replace("eidos-peer:", ""),
          "base64url"
        ).toString()
      ) as { ticket: string }
      const dev3 = await pair("Device-3-Revoked", data3.ticket)
      await peer.revoke(dev3.deviceId)

      // Export commit A, seed Device 1 with A
      const exportA = await postJson("/sync", dev1.token, { incoming: false })
      expect(exportA.status).toBe(200)
      const commitA = String(exportA.value.head)

      const seedDev1Initial = await postJson("/incoming/seed", dev1.token, {
        baseHead: commitA,
      })
      expect(seedDev1Initial).toEqual({
        status: 200,
        value: { seeded: true, alreadySeeded: false, reason: "seeded" },
      })

      // Export commit B on desktop; Device 2 still has no incoming ref
      await fs.writeFile(path.join(root, "note.md"), "commit B\n")
      const exportB = await postJson("/sync", dev1.token, { incoming: false })
      expect(exportB.status).toBe(200)
      const commitB = String(exportB.value.head)
      expect(commitB).not.toBe(commitA)
      expect(
        peer["incomingStore"](dev2.deviceId).head("refs/heads/main")
      ).toBeNull()

      // Simulated connection drop mid-request
      const dropPromise = new Promise<void>((resolve) => {
        const req = https.request(new URL("/incoming/seed", firstData.url), {
          method: "POST",
          ca: identity.cert,
          checkServerIdentity: () => undefined,
          headers: {
            Authorization: `Bearer ${dev2.token}`,
            "Content-Type": "application/json",
            "Content-Length": "100",
          },
        })
        req.on("error", () => resolve())
        req.write('{"baseHead":"')
        setTimeout(() => {
          req.destroy()
          resolve()
        }, 10)
      })

      // Fire concurrent /incoming/seed calls for Device 1, Device 2, invalid token, revoked token, and drop
      const [dev1Results, dev2Results, invalidRes, revokedRes] =
        await Promise.all([
          Promise.all(
            Array.from({ length: 5 }, () =>
              postJson("/incoming/seed", dev1.token, { baseHead: commitB })
            )
          ),
          Promise.all(
            Array.from({ length: 5 }, () =>
              postJson("/incoming/seed", dev2.token, { baseHead: commitB })
            )
          ),
          postJson("/incoming/seed", "invalid-token", { baseHead: commitB }),
          postJson("/incoming/seed", dev3.token, { baseHead: commitB }),
          dropPromise,
        ])

      // Device 1's ref is never overwritten (always already_seeded)
      for (const res of dev1Results) {
        expect(res).toEqual({
          status: 200,
          value: {
            seeded: false,
            alreadySeeded: true,
            reason: "already_seeded",
          },
        })
      }

      // Device 2 gets exactly one seeded: true and four already_seeded
      const dev2Seeded = dev2Results.filter((r) => r.value.seeded === true)
      const dev2Already = dev2Results.filter(
        (r) =>
          r.value.alreadySeeded === true && r.value.reason === "already_seeded"
      )
      expect(dev2Seeded).toHaveLength(1)
      expect(dev2Seeded[0]).toEqual({
        status: 200,
        value: { seeded: true, alreadySeeded: false, reason: "seeded" },
      })
      expect(dev2Already).toHaveLength(4)

      // Invalid & revoked tokens get 401 and create no ref
      expect(invalidRes.status).toBe(401)
      expect(revokedRes.status).toBe(401)
      expect(
        peer["incomingStore"](dev3.deviceId).head("refs/heads/main")
      ).toBeNull()

      // Device 1 and Device 2 read only their own /peer/incoming/raw/refs/heads/main
      const rawDev1 = await requestTls(
        "GET",
        "/peer/incoming/raw/refs/heads/main",
        dev1.token
      )
      const rawDev2 = await requestTls(
        "GET",
        "/peer/incoming/raw/refs/heads/main",
        dev2.token
      )
      expect(rawDev1.status).toBe(200)
      expect(rawDev1.text.trim()).toBe(commitA)
      expect(rawDev2.status).toBe(200)
      expect(rawDev2.text.trim()).toBe(commitB)

      // Server remains healthy after disconnect
      const healthCheck = await postJson("/updates", dev2.token)
      expect(healthCheck.status).toBe(200)
    } finally {
      await peer.close()
      await session.close()
      await fs.rm(directory, { recursive: true, force: true })
    }
  }, 60_000)

  it("enforces Matrix #10 (interrupted initial download recovery & retry transfer byte accounting)", async () => {
    const { DatabaseSync } = await import("node:sqlite")
    const directory = await fs.mkdtemp(
      path.join(os.tmpdir(), "eidos-peer-matrix-10-")
    )
    const root = path.join(directory, "desktop")
    const otherSpace = path.join(directory, "other-space")
    const coldPhone = path.join(directory, "cold-phone")
    const stagingPhone = path.join(directory, "staging-phone")
    const state = path.join(directory, "state")
    await Promise.all([
      fs.mkdir(root),
      fs.mkdir(otherSpace),
      fs.mkdir(coldPhone),
      fs.mkdir(stagingPhone),
    ])

    // Populate multi-file + .eidos DB Space and an unrelated sibling Space
    await fs.writeFile(path.join(otherSpace, "untouched.txt"), "sibling-intact")
    for (let i = 0; i < 6; i += 1) {
      await fs.writeFile(
        path.join(root, `asset-${i}.bin`),
        Buffer.alloc(48 * 1024, 0x41 + i)
      )
    }
    const desktopDbPath = path.join(root, "notes.eidos")
    const initDb = new DatabaseSync(desktopDbPath)
    initDb.exec(
      "CREATE TABLE rows (id INTEGER PRIMARY KEY, body TEXT); INSERT INTO rows VALUES (1, 'row-one'), (2, 'row-two');"
    )
    initDb.close()

    const graft = new GraftClient({
      sdkTransport: new GraftInProcessTransport(),
    })
    const session = await SpaceSession.create(root, state, { graft })
    const peer = new PeerService(session, state)
    let coldMobile: RepositorySession | undefined
    let stagingMobile: RepositorySession | undefined
    let tcpProxy: net.Server | undefined
    const activeSockets = new Set<net.Socket>()
    try {
      await session.enableVersioning()
      const invitation = await peer.start()
      const data = JSON.parse(
        Buffer.from(
          invitation.invitation!.replace("eidos-peer:", ""),
          "base64url"
        ).toString()
      ) as { url: string; ticket: string }
      const identity = JSON.parse(
        await fs.readFile(
          path.join(state, "peer-sync/device/identity.json"),
          "utf8"
        )
      ) as { cert: string }
      const postJson = (route: string, token: string, body: unknown = {}) =>
        new Promise<{ status: number; value: Record<string, unknown> }>(
          (resolve, reject) => {
            const request = https.request(
              new URL(route, data.url),
              {
                method: "POST",
                ca: identity.cert,
                checkServerIdentity: () => undefined,
                headers: {
                  Authorization: `Bearer ${token}`,
                  "Content-Type": "application/json",
                },
              },
              (response) => {
                let text = ""
                response.on("data", (chunk) => (text += chunk))
                response.on("end", () =>
                  resolve({
                    status: response.statusCode!,
                    value: JSON.parse(text),
                  })
                )
              }
            )
            request.on("error", reject)
            request.end(JSON.stringify(body))
          }
        )

      await postJson("/pair", data.ticket, { name: "DownloadPhone" })
      await peer.approve(true)
      const token = String((await postJson("/pair", data.ticket)).value.token)
      const exported = await postJson("/sync", token, { incoming: false })
      expect(exported.status).toBe(200)

      const targetUrl = new URL(peer["localUrl"].replace(/^graft\+/, ""))
      const targetPort = Number(targetUrl.port)
      let bytesFromServer = 0
      let abortAfterBytes: number | null = null
      let abortedOnce = false

      tcpProxy = net.createServer((client) => {
        activeSockets.add(client)
        const upstream = net.connect(targetPort, "127.0.0.1")
        activeSockets.add(upstream)
        client.pipe(upstream)
        upstream.on("data", (chunk: Buffer) => {
          bytesFromServer += chunk.byteLength
          if (
            abortAfterBytes !== null &&
            !abortedOnce &&
            bytesFromServer >= abortAfterBytes
          ) {
            abortedOnce = true
            client.destroy()
            upstream.destroy()
            return
          }
          if (!client.destroyed) client.write(chunk)
        })
        upstream.on("end", () => {
          if (!client.destroyed) client.end()
        })
        upstream.on("error", () => client.destroy())
        client.on("error", () => upstream.destroy())
        client.on("close", () => {
          activeSockets.delete(client)
          upstream.destroy()
        })
        upstream.on("close", () => activeSockets.delete(upstream))
      })
      await new Promise<void>((resolve) =>
        tcpProxy!.listen(0, "127.0.0.1", resolve)
      )
      const proxyPort = (tcpProxy.address() as net.AddressInfo).port
      const proxyRemoteUrl = `graft+http://127.0.0.1:${proxyPort}${targetUrl.pathname}`

      // Cold baseline download to measure full transfer size
      bytesFromServer = 0
      coldMobile = await RepositorySession.open(coldPhone)
      await coldMobile.init()
      await coldMobile.configureRemote({
        name: "eidos-peer",
        url: proxyRemoteUrl,
        bearerToken: peer["localToken"],
      })
      await coldMobile.fetch({ remote: "eidos-peer", branch: "main" })
      const coldBaselineBytes = bytesFromServer
      expect(coldBaselineBytes).toBeGreaterThan(64 * 1024)

      // Attempt 1: sever TCP mid-fetch at ~35% of cold baseline
      bytesFromServer = 0
      abortedOnce = false
      abortAfterBytes = Math.floor(coldBaselineBytes * 0.35)
      stagingMobile = await RepositorySession.open(stagingPhone)
      await stagingMobile.init()
      await stagingMobile.configureRemote({
        name: "eidos-peer",
        url: proxyRemoteUrl,
        bearerToken: peer["localToken"],
      })
      await expect(
        stagingMobile.fetch({ remote: "eidos-peer", branch: "main" })
      ).rejects.toThrow()
      const attempt1Bytes = bytesFromServer
      expect(abortedOnce).toBe(true)
      expect(attempt1Bytes).toBeGreaterThan(0)
      expect(attempt1Bytes).toBeLessThan(coldBaselineBytes)

      // Worktree is not finalized, and desktop / sibling Spaces are untouched
      await expect(
        fs.access(path.join(stagingPhone, "notes.eidos"))
      ).rejects.toThrow()
      await expect(
        fs.access(path.join(stagingPhone, "asset-0.bin"))
      ).rejects.toThrow()
      expect(
        await fs.readFile(path.join(otherSpace, "untouched.txt"), "utf8")
      ).toBe("sibling-intact")

      // Attempt 2: restore network and retry into the same staging .graft
      abortAfterBytes = null
      bytesFromServer = 0
      await stagingMobile.fetch({ remote: "eidos-peer", branch: "main" })
      const attempt2Bytes = bytesFromServer
      expect(attempt2Bytes).toBeGreaterThan(0)
      // Record exact byte accounting for audit output
      console.info(
        `[Matrix #10] coldBaselineBytes=${coldBaselineBytes} attempt1Bytes=${attempt1Bytes} attempt2Bytes=${attempt2Bytes}`
      )

      const plan = await stagingMobile.planMerge({
        revision: "eidos-peer/main",
      })
      await stagingMobile.applyMerge({
        revision: "eidos-peer/main",
        planToken: plan.plan_token,
      })

      // Final files and .eidos DB contents match desktop
      for (let i = 0; i < 6; i += 1) {
        const expected = await fs.readFile(path.join(root, `asset-${i}.bin`))
        const actual = await fs.readFile(
          path.join(stagingPhone, `asset-${i}.bin`)
        )
        expect(actual.equals(expected)).toBe(true)
      }
      const phoneDb = new DatabaseSync(path.join(stagingPhone, "notes.eidos"), {
        readOnly: true,
      })
      try {
        expect(
          phoneDb.prepare("SELECT id, body FROM rows ORDER BY id").all()
        ).toEqual([
          { id: 1, body: "row-one" },
          { id: 2, body: "row-two" },
        ])
      } finally {
        phoneDb.close()
      }
    } finally {
      for (const socket of activeSockets) socket.destroy()
      await new Promise<void>((resolve) =>
        tcpProxy ? tcpProxy.close(() => resolve()) : resolve()
      )
      await stagingMobile?.close()
      await coldMobile?.close()
      await peer.close()
      await session.close()
      await fs.rm(directory, { recursive: true, force: true })
    }
  }, 60_000)

  it("enforces Matrix #11 (>256 MiB / HTTP 413 rejection, Connection: close, zero orphan upload-* files, and recovery)", async () => {
    const directory = await fs.mkdtemp(
      path.join(os.tmpdir(), "eidos-peer-matrix-11-")
    )
    const root = path.join(directory, "desktop")
    const phone = path.join(directory, "phone")
    const state = path.join(directory, "state")
    const unitStoreDir = path.join(directory, "unit-object-store")
    await Promise.all([fs.mkdir(root), fs.mkdir(phone), fs.mkdir(unitStoreDir)])
    await fs.writeFile(path.join(root, "note.md"), "initial\n")

    // 1. Direct PeerObjectStore check: both Uint8Array and streaming > maxObjectBytes throw GraftProtocolError(413) and clean up temp upload-* files
    const storeLimit = 32 * 1024
    const unitStore = new PeerObjectStore(unitStoreDir, undefined, {
      maxObjectBytes: storeLimit,
    })
    try {
      const oversizeBuf = new Uint8Array(storeLimit + 1)
      await expect(
        unitStore.put("objects/oversize-buf", oversizeBuf)
      ).rejects.toMatchObject({
        name: "GraftProtocolError",
        status: 413,
        code: "payload_too_large",
      })
      const oversizeStream = new ReadableStream<Uint8Array<ArrayBuffer>>({
        start(controller) {
          controller.enqueue(new Uint8Array(20 * 1024))
          controller.enqueue(new Uint8Array(20 * 1024))
          controller.close()
        },
      })
      let streamErr: unknown
      try {
        await unitStore.putIfAbsent("objects/oversize-stream", oversizeStream)
      } catch (err) {
        streamErr = err
      }
      expect(streamErr).toBeInstanceOf(GraftProtocolError)
      expect(streamErr).toMatchObject({
        status: 413,
        code: "payload_too_large",
      })
      const unitBlobFiles = await fs.readdir(path.join(unitStoreDir, "blobs"))
      expect(unitBlobFiles.filter((f) => f.startsWith("upload-"))).toEqual([])
    } finally {
      unitStore.close()
    }

    // 2. PeerService default limit is 256 MiB, and an oversized upload on /peer/incoming returns HTTP 413 with Connection: close
    const graft = new GraftClient({
      sdkTransport: new GraftInProcessTransport(),
    })
    const session = await SpaceSession.create(root, state, { graft })
    const defaultPeer = new PeerService(session, state)
    expect(defaultPeer["maxRequestBytes"]).toBe(256 * 1024 * 1024)

    const peer = new PeerService(session, state, undefined, undefined, {
      maxRequestBytes: 64 * 1024,
    })
    let mobile: RepositorySession | undefined
    try {
      await session.enableVersioning()
      const invitation = await peer.start()
      const data = JSON.parse(
        Buffer.from(
          invitation.invitation!.replace("eidos-peer:", ""),
          "base64url"
        ).toString()
      ) as { url: string; ticket: string }
      const identity = JSON.parse(
        await fs.readFile(
          path.join(state, "peer-sync/device/identity.json"),
          "utf8"
        )
      ) as { cert: string }
      const postJson = (route: string, token: string, body: unknown = {}) =>
        new Promise<{ status: number; value: Record<string, unknown> }>(
          (resolve, reject) => {
            const request = https.request(
              new URL(route, data.url),
              {
                method: "POST",
                ca: identity.cert,
                checkServerIdentity: () => undefined,
                headers: {
                  Authorization: `Bearer ${token}`,
                  "Content-Type": "application/json",
                },
              },
              (response) => {
                let text = ""
                response.on("data", (chunk) => (text += chunk))
                response.on("end", () =>
                  resolve({
                    status: response.statusCode!,
                    value: JSON.parse(text),
                  })
                )
              }
            )
            request.on("error", reject)
            request.end(JSON.stringify(body))
          }
        )

      await postJson("/pair", data.ticket, { name: "OversizePhone" })
      await peer.approve(true)
      const token = String((await postJson("/pair", data.ticket)).value.token)
      const deviceId = peer.status().devices[0].id
      const exported = await postJson("/sync", token, { incoming: false })
      expect(exported.status).toBe(200)
      const initialHead = String(exported.value.head)

      const seedRes = await postJson("/incoming/seed", token, {
        baseHead: initialHead,
      })
      expect(seedRes.value).toMatchObject({ seeded: true })
      const incomingStore = peer["incomingStore"](deviceId)
      expect(incomingStore.readText("refs/heads/main")?.trim()).toBe(
        initialHead
      )

      // Stream an 80 KiB payload (> 64 KiB cap) to /peer/incoming
      const oversizePayload = Buffer.alloc(80 * 1024, 0x5a)
      const upload413 = await new Promise<{
        status: number
        connection?: string
      }>((resolve, reject) => {
        const request = https.request(
          new URL(
            "/peer/incoming/raw-if-not-exists/objects/oversize-test",
            data.url
          ),
          {
            method: "PUT",
            ca: identity.cert,
            checkServerIdentity: () => undefined,
            headers: {
              Authorization: `Bearer ${token}`,
              "Graft-Protocol": "1",
              Connection: "keep-alive",
            },
          },
          (response) => {
            response.resume()
            response.on("end", () =>
              resolve({
                status: response.statusCode!,
                connection: response.headers.connection,
              })
            )
          }
        )
        request.on("error", (err) => {
          // Server closing connection early on 413 may trigger EPIPE/ECONNRESET on write
          const code = (err as NodeJS.ErrnoException).code
          if (code === "EPIPE" || code === "ECONNRESET") return
          reject(err)
        })
        request.end(oversizePayload)
      })
      expect(upload413.status).toBe(413)
      expect(upload413.connection).toBe("close")

      // Zero orphan upload-* files and incoming ref unchanged
      const incomingBlobs = await fs.readdir(
        path.join(
          state,
          "peer-sync",
          session.canonical.id,
          "incoming",
          deviceId,
          "blobs"
        )
      )
      expect(incomingBlobs.filter((f) => f.startsWith("upload-"))).toEqual([])
      expect(incomingStore.readText("refs/heads/main")?.trim()).toBe(
        initialHead
      )

      // Subsequent normal sync succeeds cleanly
      mobile = await RepositorySession.open(phone)
      await mobile.init()
      await mobile.configureRemote({
        name: "eidos-peer",
        url: peer["localUrl"],
        bearerToken: peer["localToken"],
      })
      await mobile.configureRemote({
        name: "eidos-incoming",
        url: peer["localUrl"].replace("/peer/space", "/peer/incoming"),
        bearerToken: token,
      })
      await mobile.fetch({ remote: "eidos-peer", branch: "main" })
      const initPlan = await mobile.planMerge({ revision: "eidos-peer/main" })
      await mobile.applyMerge({
        revision: "eidos-peer/main",
        planToken: initPlan.plan_token,
      })
      await fs.writeFile(path.join(phone, "note.md"), "after 413 recovery\n")
      await mobile.addAll()
      await mobile.commit("normal edit after 413")
      await mobile.push({ remote: "eidos-incoming", branch: "main" })
      const normalSync = await postJson("/sync", token, { incoming: true })
      expect(normalSync).toMatchObject({
        status: 200,
        value: { state: "ready" },
      })
      expect(await fs.readFile(path.join(root, "note.md"), "utf8")).toBe(
        "after 413 recovery\n"
      )
    } finally {
      await mobile?.close()
      await peer.close()
      await session.close()
      await fs.rm(directory, { recursive: true, force: true })
    }
  }, 60_000)

  it("enforces Matrix #9 (S5 .eidos same-row same-field conflict -> needs_review -> desktop resolution -> mobile re-sync)", async () => {
    const { DatabaseSync } = await import("node:sqlite")
    const directory = await fs.mkdtemp(
      path.join(os.tmpdir(), "eidos-peer-matrix-9-")
    )
    const root = path.join(directory, "ConflictSpace")
    const phone = path.join(directory, "phone")
    const state = path.join(directory, "state")
    await Promise.all([fs.mkdir(root), fs.mkdir(phone)])

    const desktopDbPath = path.join(root, "notes.eidos")
    const phoneDbPath = path.join(phone, "notes.eidos")
    const initDb = new DatabaseSync(desktopDbPath)
    initDb.exec(
      "CREATE TABLE rows (id INTEGER PRIMARY KEY, title TEXT); INSERT INTO rows VALUES (1, 'initial');"
    )
    initDb.close()

    const graft = new GraftClient({
      sdkTransport: new GraftInProcessTransport(),
    })
    const session = await SpaceSession.create(root, state, { graft })
    vi.spyOn(session.runtimePool, "validatePaths").mockResolvedValue(undefined)
    vi.spyOn(session.runtimePool, "inspectMergeTables").mockResolvedValue([
      "rows",
    ])
    const peer = new PeerService(session, state)
    let mobile: RepositorySession | undefined
    try {
      await session.enableVersioning()
      const invitation = await peer.start()
      const data = JSON.parse(
        Buffer.from(
          invitation.invitation!.replace("eidos-peer:", ""),
          "base64url"
        ).toString()
      ) as { url: string; ticket: string }
      const identity = JSON.parse(
        await fs.readFile(
          path.join(state, "peer-sync/device/identity.json"),
          "utf8"
        )
      ) as { cert: string }
      const postJson = (route: string, token: string, body: unknown = {}) =>
        new Promise<{ status: number; value: Record<string, unknown> }>(
          (resolve, reject) => {
            const request = https.request(
              new URL(route, data.url),
              {
                method: "POST",
                ca: identity.cert,
                checkServerIdentity: () => undefined,
                headers: {
                  Authorization: `Bearer ${token}`,
                  "Content-Type": "application/json",
                },
              },
              (response) => {
                let text = ""
                response.on("data", (chunk) => (text += chunk))
                response.on("end", () =>
                  resolve({
                    status: response.statusCode!,
                    value: JSON.parse(text),
                  })
                )
              }
            )
            request.on("error", reject)
            request.end(JSON.stringify(body))
          }
        )

      const readRows = (dbFile: string) => {
        const db = new DatabaseSync(dbFile, { readOnly: true })
        try {
          return db.prepare("SELECT id, title FROM rows ORDER BY id").all()
        } finally {
          db.close()
        }
      }

      await postJson("/pair", data.ticket, { name: "ConflictPhone" })
      await peer.approve(true)
      const token = String((await postJson("/pair", data.ticket)).value.token)

      // Export commit A and download to phone
      const exportA = await postJson("/sync", token, { incoming: false })
      expect(exportA.status).toBe(200)
      const commitA = String(exportA.value.head)

      mobile = await RepositorySession.open(phone)
      await mobile.init()
      await mobile.configureRemote({
        name: "eidos-peer",
        url: peer["localUrl"],
        bearerToken: peer["localToken"],
      })
      await mobile.configureRemote({
        name: "eidos-incoming",
        url: peer["localUrl"].replace("/peer/space", "/peer/incoming"),
        bearerToken: token,
      })
      await mobile.fetch({ remote: "eidos-peer", branch: "main" })
      const initPlan = await mobile.planMerge({ revision: "eidos-peer/main" })
      await mobile.applyMerge({
        revision: "eidos-peer/main",
        planToken: initPlan.plan_token,
      })

      // Offline edits on same row (id=1), same field (title)
      const dDb = new DatabaseSync(desktopDbPath)
      dDb.exec("UPDATE rows SET title = 'desktop edit' WHERE id = 1;")
      dDb.close()

      const pDb = new DatabaseSync(phoneDbPath)
      pDb.exec("UPDATE rows SET title = 'phone edit' WHERE id = 1;")
      pDb.close()
      await mobile.addAll()
      await mobile.commit("phone conflict edit")

      expect(
        await postJson("/incoming/seed", token, { baseHead: commitA })
      ).toMatchObject({ status: 200, value: { seeded: true } })
      await mobile.push({ remote: "eidos-incoming", branch: "main" })

      // Phone syncs -> needs_review with Space/Device correlation
      const conflictSync = await postJson("/sync", token, { incoming: true })
      expect(conflictSync).toEqual({
        status: 200,
        value: {
          state: "needs_review",
          protocol: 2,
          space: session.canonical.id,
          spaceName: "ConflictSpace",
          device: "ConflictPhone",
        },
      })
      expect(peer.status().activity).toMatchObject({
        state: "review",
        device: "ConflictPhone",
        spaceName: "ConflictSpace",
      })

      let review = await session.getSyncMergeStatus()
      expect(review.state).toBe("merging")
      if (review.state !== "merging") throw new Error("Expected merging state")

      // Both sides retain their local values during review
      expect(readRows(desktopDbPath)).toEqual([
        { id: 1, title: "desktop edit" },
      ])
      expect(readRows(phoneDbPath)).toEqual([{ id: 1, title: "phone edit" }])

      // Resolve on desktop via real SpaceSession merge APIs
      const mergePaths = await session.listSyncMergePaths(review.stateToken)
      expect(mergePaths.items.some((item) => item.path === "notes.eidos")).toBe(
        true
      )
      review = await session.resolveSyncMergeCell(
        review.stateToken,
        "notes.eidos",
        "rows",
        1,
        "title",
        "ours"
      )
      if (review.state !== "merging")
        throw new Error("Expected staged merge review")
      const completed = await session.continueSyncMerge(
        review.stateToken,
        "Resolve notes.eidos cell conflict"
      )
      expect(completed.state).toBe("none")

      // Phone re-syncs -> ready, fetches & fast-forwards
      const afterResolve = await postJson("/sync", token, { incoming: true })
      expect(afterResolve).toMatchObject({
        status: 200,
        value: { state: "ready" },
      })
      await mobile.fetch({ remote: "eidos-peer", branch: "main" })
      const ffPlan = await mobile.planMerge({ revision: "eidos-peer/main" })
      expect(ffPlan.kind).toBe("fast_forward")
      await mobile.applyMerge({
        revision: "eidos-peer/main",
        planToken: ffPlan.plan_token,
      })

      // Both desktop and phone .eidos DBs have the exact resolved value
      expect(readRows(desktopDbPath)).toEqual([
        { id: 1, title: "desktop edit" },
      ])
      expect(readRows(phoneDbPath)).toEqual([{ id: 1, title: "desktop edit" }])

      // Follow-up incremental phone edit syncs cleanly
      const pDb2 = new DatabaseSync(phoneDbPath)
      pDb2.exec("INSERT INTO rows VALUES (2, 'follow-up after resolve');")
      pDb2.close()
      await mobile.addAll()
      await mobile.commit("follow-up row after conflict resolution")
      await mobile.push({ remote: "eidos-incoming", branch: "main" })
      const followUp = await postJson("/sync", token, { incoming: true })
      expect(followUp).toMatchObject({
        status: 200,
        value: { state: "ready" },
      })
      expect(readRows(desktopDbPath)).toEqual([
        { id: 1, title: "desktop edit" },
        { id: 2, title: "follow-up after resolve" },
      ])
      expect(readRows(phoneDbPath)).toEqual([
        { id: 1, title: "desktop edit" },
        { id: 2, title: "follow-up after resolve" },
      ])
    } finally {
      await mobile?.close()
      await peer.close()
      await session.close()
      await fs.rm(directory, { recursive: true, force: true })
    }
  }, 60_000)

  it("resolves monotonic merge instants past future input updated_at timestamps and ignores missing/non-SQLite files", async () => {
    const { DatabaseSync } = await import("node:sqlite")
    const directory = await fs.mkdtemp(
      path.join(os.tmpdir(), "eidos-monotonic-merge-instant-")
    )
    try {
      const basePath = path.join(directory, "base.eidos")
      const theirsPath = path.join(directory, "theirs.eidos")
      const notSqlitePath = path.join(directory, "not-sqlite.txt")
      const missingPath = path.join(directory, "missing.eidos")
      await fs.writeFile(notSqlitePath, "plain text, not a sqlite db")

      const baseMs = Date.parse("2026-06-01T12:00:00.000Z")
      const candidateMs = baseMs + 5_000
      const futureMs = candidateMs + 60_000

      const baseDb = new DatabaseSync(basePath)
      baseDb.exec(
        `CREATE TABLE eidos__meta (key TEXT PRIMARY KEY, value TEXT, updated_at TEXT);
         INSERT INTO eidos__meta VALUES ('revision', '1', '${new Date(baseMs).toISOString()}');`
      )
      baseDb.close()

      const theirsDb = new DatabaseSync(theirsPath)
      theirsDb.exec(
        `CREATE TABLE eidos__meta (key TEXT PRIMARY KEY, value TEXT, updated_at TEXT);
         CREATE TABLE eidos__tables (id TEXT PRIMARY KEY, updated_at TEXT);
         INSERT INTO eidos__meta VALUES ('revision', '2', '${new Date(candidateMs - 1_000).toISOString()}');
         INSERT INTO eidos__tables VALUES ('tbl_1', '${new Date(futureMs).toISOString()}');`
      )
      theirsDb.close()

      // Already ahead of base -> returns exact candidateUnixMs
      expect(resolveMonotonicMergeInstant(candidateMs, [basePath])).toBe(
        new Date(candidateMs).toISOString()
      )
      // Theirs is +60s ahead -> advances strictly to maxInput + 1ms
      expect(
        resolveMonotonicMergeInstant(candidateMs, [
          basePath,
          theirsPath,
          notSqlitePath,
          missingPath,
        ])
      ).toBe(new Date(futureMs + 1).toISOString())
      // Missing / non-SQLite paths alone do not fail
      expect(
        resolveMonotonicMergeInstant(candidateMs, [missingPath, notSqlitePath])
      ).toBe(new Date(candidateMs).toISOString())
    } finally {
      await fs.rm(directory, { recursive: true, force: true })
    }
  })

  it("merges cleanly when phone eidos__meta/eidos__tables updated_at is +60s ahead of desktop clock (clock-not-after-input)", async () => {
    const { DatabaseSync } = await import("node:sqlite")
    const { createEidosFile, mergeEidosSystemMetadataFiles, openEidosFile } =
      await import("@eidos.space/eidos-file/node-sqlite")

    const directory = await fs.mkdtemp(
      path.join(os.tmpdir(), "eidos-peer-clock-skew-")
    )
    const root = path.join(directory, "ClockSkewSpace")
    const phone = path.join(directory, "phone")
    const state = path.join(directory, "state")
    await Promise.all([fs.mkdir(root), fs.mkdir(phone)])

    const desktopDbPath = path.join(root, "tasks.eidos")
    const phoneDbPath = path.join(phone, "tasks.eidos")

    // Create a real Eidos File 1.0 database with a default table and initial row
    const initRuntime = createEidosFile(desktopDbPath, {
      defaultTable: {
        name: "Tasks",
        fields: [{ name: "Title", type: "text" }],
      },
    })
    const table = initRuntime.listTables()[0]
    const titleField = initRuntime
      .listFields(table.id)
      .find((f) => f.name === "Title")!
    initRuntime.insertRow(table.id, { [titleField.id]: "initial" })
    initRuntime.close()

    const graft = new GraftClient({
      sdkTransport: new GraftInProcessTransport(),
    })
    const session = await SpaceSession.create(root, state, { graft })
    vi.spyOn(session.runtimePool, "validatePaths").mockResolvedValue(undefined)
    vi.spyOn(session.runtimePool, "inspectMergeTables").mockResolvedValue([
      table.id,
    ])
    const mergeMetaCalls: Array<{
      operationInstant: string
      outcome: string
    }> = []
    vi.spyOn(session.runtimePool, "mergeSystemMetadata").mockImplementation(
      async (options) => {
        const result = mergeEidosSystemMetadataFiles(options)
        mergeMetaCalls.push({
          operationInstant: options.operationInstant,
          outcome: result.outcome,
        })
        return result
      }
    )

    const peer = new PeerService(session, state)
    let mobile: RepositorySession | undefined
    try {
      await session.enableVersioning()
      const invitation = await peer.start()
      const data = JSON.parse(
        Buffer.from(
          invitation.invitation!.replace("eidos-peer:", ""),
          "base64url"
        ).toString()
      ) as { url: string; ticket: string }
      const identity = JSON.parse(
        await fs.readFile(
          path.join(state, "peer-sync/device/identity.json"),
          "utf8"
        )
      ) as { cert: string }
      const postJson = (route: string, token: string, body: unknown = {}) =>
        new Promise<{ status: number; value: Record<string, unknown> }>(
          (resolve, reject) => {
            const request = https.request(
              new URL(route, data.url),
              {
                method: "POST",
                ca: identity.cert,
                checkServerIdentity: () => undefined,
                headers: {
                  Authorization: `Bearer ${token}`,
                  "Content-Type": "application/json",
                },
              },
              (response) => {
                let text = ""
                response.on("data", (chunk) => (text += chunk))
                response.on("end", () =>
                  resolve({
                    status: response.statusCode!,
                    value: JSON.parse(text),
                  })
                )
              }
            )
            request.on("error", reject)
            request.end(JSON.stringify(body))
          }
        )

      await postJson("/pair", data.ticket, { name: "SkewPhone" })
      await peer.approve(true)
      const token = String((await postJson("/pair", data.ticket)).value.token)

      const exportA = await postJson("/sync", token, { incoming: false })
      expect(exportA.status).toBe(200)
      const commitA = String(exportA.value.head)

      mobile = await RepositorySession.open(phone)
      await mobile.init()
      await mobile.configureRemote({
        name: "eidos-peer",
        url: peer["localUrl"],
        bearerToken: peer["localToken"],
      })
      await mobile.configureRemote({
        name: "eidos-incoming",
        url: peer["localUrl"].replace("/peer/space", "/peer/incoming"),
        bearerToken: token,
      })
      await mobile.fetch({ remote: "eidos-peer", branch: "main" })
      const initPlan = await mobile.planMerge({ revision: "eidos-peer/main" })
      await mobile.applyMerge({
        revision: "eidos-peer/main",
        planToken: initPlan.plan_token,
      })

      // Desktop makes a non-conflicting edit at local clock
      const dRuntime = openEidosFile(desktopDbPath)
      dRuntime.insertRow(table.id, { [titleField.id]: "from-desktop" })
      dRuntime.close()

      // Phone makes a non-conflicting edit AND simulates +60s clock skew on eidos__meta & eidos__tables
      const pRuntime = openEidosFile(phoneDbPath)
      pRuntime.insertRow(table.id, { [titleField.id]: "from-phone-skew" })
      pRuntime.close()

      const futureMs = Date.now() + 60_000
      const futureIso = new Date(futureMs).toISOString()
      const pRaw = new DatabaseSync(phoneDbPath)
      pRaw.prepare("UPDATE eidos__meta SET updated_at = ?").run(futureIso)
      pRaw.prepare("UPDATE eidos__tables SET updated_at = ?").run(futureIso)
      pRaw.close()

      await mobile.addAll()
      await mobile.commit("phone edit with +60s clock skew")

      expect(
        await postJson("/incoming/seed", token, { baseHead: commitA })
      ).toMatchObject({ status: 200, value: { seeded: true } })
      await mobile.push({ remote: "eidos-incoming", branch: "main" })

      // Sync must merge automatically with zero clock-not-after-input failure
      const syncRes = await postJson("/sync", token, { incoming: true })
      expect(syncRes).toMatchObject({
        status: 200,
        value: { state: "ready" },
      })
      if (mergeMetaCalls.length > 0) {
        expect(mergeMetaCalls.every((c) => c.outcome === "merged")).toBe(true)
        expect(
          mergeMetaCalls.every((c) => Date.parse(c.operationInstant) > futureMs)
        ).toBe(true)
      }

      await mobile.fetch({ remote: "eidos-peer", branch: "main" })
      const ffPlan = await mobile.planMerge({ revision: "eidos-peer/main" })
      expect(ffPlan.kind).toBe("fast_forward")
      await mobile.applyMerge({
        revision: "eidos-peer/main",
        planToken: ffPlan.plan_token,
      })

      const readTitles = (dbFile: string) => {
        const rt = openEidosFile(dbFile, { readonly: true })
        try {
          return rt
            .queryRows(table.id, { limit: 50 })
            .rows.map((r) => String(r.fields[titleField.id]))
            .sort()
        } finally {
          rt.close()
        }
      }
      const expectedTitles = ["from-desktop", "from-phone-skew", "initial"]
      expect(readTitles(desktopDbPath)).toEqual(expectedTitles)
      expect(readTitles(phoneDbPath)).toEqual(expectedTitles)
    } finally {
      await mobile?.close()
      await peer.close()
      await session.close()
      await fs.rm(directory, { recursive: true, force: true })
    }
  }, 60_000)
})
