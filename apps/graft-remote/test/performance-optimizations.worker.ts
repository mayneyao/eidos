import { env } from "cloudflare:workers"
import {
  evictDurableObject,
  runInDurableObject,
  runDurableObjectAlarm,
} from "cloudflare:test"
import { openCloudflareRepository } from "@eidos.space/graft-remote-cloudflare"
import { describe, expect, it, vi } from "vitest"

import { createGraftRemoteWorker } from "../src"
import { namespaceForUser, type EidosPrincipal } from "../src/auth"

const ORIGIN = "https://sync.eidos.space"

async function createFixture() {
  const userId = "perf-opt-" + crypto.randomUUID()
  const namespace = await namespaceForUser(userId)
  const principal: EidosPrincipal = {
    userId,
    namespace,
    syncAccess: {
      version: 1,
      revision: 1,
      service: "eidos_sync",
      access: "read_write",
      quotaBytes: 1_000_000_000,
      deviceLimit: 0,
    },
  }
  const worker = createGraftRemoteWorker({
    authenticate: async () => principal,
  })
  const request = (
    path: string,
    init: RequestInit = {},
    bindings: Env = env
  ) => {
    const headers = new Headers(init.headers)
    headers.set("Graft-Protocol", "1")
    return worker.request(ORIGIN + path, { ...init, headers }, bindings)
  }
  return {
    userId,
    namespace,
    principal,
    worker,
    request,
    directory: env.GRAFT_DIRECTORY.getByName(namespace),
    usage: env.GRAFT_USAGE.getByName(namespace),
  }
}

describe("graft-remote performance optimizations", () => {
  it("reconciles old Worker writes and deletions after an upgrade rollback", async () => {
    const f = await createFixture()
    await f.usage.observeExisting({
      repositoryId: "repo",
      path: "a",
      actualBytes: 25,
      quotaBytes: 100,
    })
    await runInDurableObject(f.usage, (_instance, state) => {
      state.storage.sql.exec("DELETE FROM immutable_objects")
      state.storage.sql.exec(
        "INSERT INTO immutable_objects VALUES ('repo','b',60,0)"
      )
      state.storage.sql.exec(
        "INSERT INTO byte_reservations VALUES ('hold','repo','c',10,?,0)",
        Date.now() + 60000
      )
    })
    await evictDurableObject(f.usage)
    expect(await f.usage.summary(100)).toMatchObject({
      usedBytes: 60,
      reservedBytes: 10,
      remainingBytes: 30,
    })
  })

  it("concurrent plain and encrypted provisioning agree with the durable winner", async () => {
    const f = await createFixture()
    const name = "concurrent-profile"
    const results = await Promise.all(
      [false, true].map((encrypted) =>
        f.request("/api/graft/repositories/" + name, {
          method: "PUT",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            display_name: name,
            ...(encrypted ? { encryption: "encrypted-remote-v1" } : {}),
          }),
        })
      )
    )
    expect(results.filter((r) => r.ok)).toHaveLength(1)
    const profile = await env.GRAFT_REPOSITORIES.getByName(
      f.namespace + "/" + name
    ).getProfile()
    const row = await f.directory.findRepository(name, f.userId)
    expect(row?.profile).toEqual(profile)
    const winner = await results
      .find((r) => r.ok)!
      .json<{ encryption: unknown }>()
    expect(winner.encryption).toEqual(
      profile?.profile === "plain" ? null : profile
    )
  })

  it("drains a storage read admitted before deletion", async () => {
    const f = await createFixture()
    const name = "reading"
    const id = f.namespace + "/" + name
    await f.request("/api/graft/repositories/" + name, { method: "PUT" })
    const backend = await openCloudflareRepository(
      { objects: env.GRAFT_OBJECTS, repositories: env.GRAFT_REPOSITORIES },
      id
    )
    await backend.put("refs/heads/main", new TextEncoder().encode("saved"))
    let entered!: () => void
    let release!: () => void
    const started = new Promise<void>((resolve) => {
      entered = resolve
    })
    const allowed = new Promise<void>((resolve) => {
      release = resolve
    })
    const get = backend.get.bind(backend)
    backend.get = async (...args) => {
      entered()
      await allowed
      return get(...args)
    }
    const worker = createGraftRemoteWorker({
      authenticate: async () => f.principal,
      createBackend: () => backend,
    })
    const url = "/" + id + "/raw/refs/heads/main"
    const running = worker.request(
      ORIGIN + url,
      { headers: { "Graft-Protocol": "1" } },
      env
    )
    await started
    try {
      await f.request("/api/graft/repositories/" + name, { method: "DELETE" })
      await runDurableObjectAlarm(f.directory)
      expect((await f.request(url)).status).toBe(404)
      expect(await f.directory.listManagedRepositories(f.userId)).toMatchObject(
        [{ name, status: "deleting" }]
      )
    } finally {
      release()
    }
    expect(await (await running).text()).toBe("saved")
  })

  it("keeps SyncUsageDurableObject O(1) totals exact across reserve, commit, release, expiry, and purge", async () => {
    const f = await createFixture()
    const repoA = `${f.namespace}/repo-a`
    const repoB = `${f.namespace}/repo-b`

    const r1 = await f.usage.reserve({
      reservationId: "res-1",
      repositoryId: repoA,
      path: "objects/a1",
      bytes: 100,
      quotaBytes: 1_000,
      enforce: true,
    })
    expect(r1.ok).toBe(true)
    if (r1.ok) {
      expect(r1.summary.usedBytes).toBe(0)
      expect(r1.summary.reservedBytes).toBe(100)
    }

    const r2 = await f.usage.reserve({
      reservationId: "res-2",
      repositoryId: repoA,
      path: "objects/a2",
      bytes: 250,
      quotaBytes: 1_000,
      enforce: true,
    })
    expect(r2.ok).toBe(true)
    if (r2.ok) {
      expect(r2.summary.reservedBytes).toBe(350)
    }

    // Commit res-1 with actualBytes = 120
    const afterCommit = await f.usage.commit({
      reservationId: "res-1",
      actualBytes: 120,
      quotaBytes: 1_000,
    })
    expect(afterCommit).toMatchObject({ usedBytes: 120, reservedBytes: 250 })

    // Release res-2
    const afterRelease = await f.usage.release("res-2", 1_000)
    expect(afterRelease).toMatchObject({ usedBytes: 120, reservedBytes: 0 })

    // Observe existing (idempotent on duplicate)
    await f.usage.observeExisting({
      repositoryId: repoB,
      path: "objects/b1",
      actualBytes: 300,
      quotaBytes: 1_000,
    })
    const dupObserve = await f.usage.observeExisting({
      repositoryId: repoB,
      path: "objects/b1",
      actualBytes: 300,
      quotaBytes: 1_000,
    })
    expect(dupObserve).toMatchObject({ usedBytes: 420, reservedBytes: 0 })

    // Evict and verify totals survive restart
    await evictDurableObject(f.usage)
    expect(await f.usage.summary(1_000)).toMatchObject({
      usedBytes: 420,
      reservedBytes: 0,
    })

    // Purge repoA and verify only repoB remains
    await f.usage.purgeRepository(repoA)
    expect(await f.usage.summary(1_000)).toMatchObject({
      usedBytes: 300,
      reservedBytes: 0,
    })
  })

  it("reads encryption and update time in one metadata lookup per listed repository", async () => {
    const f = await createFixture()
    for (const [name, encrypted] of [
      ["plain-one", false],
      ["enc-one", true],
      ["plain-two", false],
    ] as const) {
      const created = await f.request(`/api/graft/repositories/${name}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          display_name: name,
          ...(encrypted ? { encryption: "encrypted-remote-v1" } : {}),
        }),
      })
      expect(created.status).toBe(201)
      await created.text()
    }

    const getByNameSpy = vi.spyOn(env.GRAFT_REPOSITORIES, "getByName")
    try {
      const listed = await f.request("/api/graft/repositories")
      expect(listed.status).toBe(200)
      const body = (await listed.json()) as {
        repositories: Array<{
          name: string
          encryption: { profile: string } | null
          updated_at: number | null
        }>
      }
      expect(body.repositories).toHaveLength(3)
      const byName = Object.fromEntries(
        body.repositories.map((r) => [r.name, r.encryption?.profile ?? null])
      )
      expect(byName).toEqual({
        "plain-one": null,
        "enc-one": "encrypted-remote-v1",
        "plain-two": null,
      })
      expect(
        body.repositories.map((repository) => repository.updated_at)
      ).toEqual([null, null, null])
      expect(getByNameSpy).toHaveBeenCalledTimes(body.repositories.length)
    } finally {
      getByNameSpy.mockRestore()
    }
  })

  it("admits read-only requests without lease rows while still fencing deletion immediately", async () => {
    const f = await createFixture()
    const created = await f.request("/api/graft/repositories/read-fast", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ display_name: "Read Fast" }),
    })
    expect(created.status).toBe(201)
    await created.text()

    const descriptor = await f.request(`/${f.namespace}/read-fast`)
    expect(descriptor.status).toBe(200)
    await descriptor.text()

    const leaseCount = await runInDurableObject(
      f.directory,
      (_instance, state) =>
        state.storage.sql
          .exec<{ count: number }>(
            "SELECT COUNT(*) AS count FROM repository_requests"
          )
          .one().count
    )
    expect(leaseCount).toBe(0)

    const deleted = await f.request("/api/graft/repositories/read-fast", {
      method: "DELETE",
    })
    expect(deleted.status).toBe(202)
    await deleted.text()

    const afterDelete = await f.request(`/${f.namespace}/read-fast`)
    expect(afterDelete.status).toBe(404)
    await afterDelete.text()
  })
})
