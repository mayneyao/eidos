import { EIDOS_LITE_SERVICE_ENVIRONMENTS } from "../../shared/service-environment"
import { OfficialSyncClient, syncEncryption } from "./official-sync-client"

const staging = EIDOS_LITE_SERVICE_ENVIRONMENTS.staging

describe("OfficialSyncClient", () => {
  it("rejects unsupported encrypted identities and a downgraded creation response", async () => {
    const encryption = {
      profile: "encrypted-remote-v1",
      suite: 1,
      version: 1,
      uuid: "00010203-0405-4607-8809-0a0b0c0d0e0f",
    }
    expect(syncEncryption(encryption)).toEqual(encryption)
    expect(() => syncEncryption({ ...encryption, suite: 2 })).toThrow()
    expect(() =>
      syncEncryption({ ...encryption, uuid: "not-a-uuid" })
    ).toThrow()
    const fetchImpl = vi.fn(async (input: RequestInfo | URL) =>
      String(input).endsWith("/.well-known/graft")
        ? Response.json({
            service: "eidos-graft-remote",
            protocol: "graft-remote",
            version: 1,
            remote_url_template:
              staging.syncRemoteOrigin + "/{namespace}/{repository}",
            authentication: {
              scheme: "bearer",
              authority: staging.accountOrigin,
            },
          })
        : Response.json({
            created: true,
            namespace: "u-test",
            repository: "preview",
            remote_url: staging.syncRemoteOrigin + "/u-test/preview",
          })
    )
    const client = new OfficialSyncClient(staging, fetchImpl)
    await expect(
      client.provisionRepository("preview", "Preview", "synthetic-token", true)
    ).rejects.toMatchObject({ code: "invalid-response" })
  })
  it("discovers, lists, and provisions only staging Remote repositories", async () => {
    const requests: Array<{ url: string; init?: RequestInit }> = []
    const fetchImpl = vi.fn(async (input: string | URL, init?: RequestInit) => {
      const url = String(input)
      requests.push({ url, init })
      if (url.endsWith("/.well-known/graft")) {
        return Response.json({
          service: "eidos-graft-remote",
          protocol: "graft-remote",
          version: 1,
          remote_url_template:
            "https://sync-staging.eidos.space/{namespace}/{repository}",
          authentication: {
            scheme: "bearer",
            authority: "https://staging.eidos.space",
          },
        })
      }
      if (url.endsWith("/api/graft/usage")) {
        return Response.json({
          namespace: "u-alice",
          enforcement: "enforce",
          usedBytes: 2_147_483_648,
          reservedBytes: 536_870_912,
          quotaBytes: 10_737_418_240,
          remainingBytes: 8_053_063_680,
        })
      }
      if (init?.method === "PUT") {
        return Response.json({
          created: true,
          namespace: "u-alice",
          repository: "project",
          remote_url: "https://sync-staging.eidos.space/u-alice/project",
        })
      }
      if (init?.method === "PATCH") {
        return Response.json({
          namespace: "u-alice",
          repository: "project",
          display_name: "Research Notes",
          remote_url: "https://sync-staging.eidos.space/u-alice/project",
        })
      }
      return Response.json({
        namespace: "u-alice",
        repositories: [
          {
            name: "project",
            display_name: "Research Notes",
            created_at: 123,
            remote_url: "https://sync-staging.eidos.space/u-alice/project",
          },
        ],
      })
    }) as unknown as typeof fetch
    const client = new OfficialSyncClient(staging, fetchImpl)
    await expect(client.listRepositories("secret")).resolves.toEqual({
      management: { rename: false, delete: false },
      namespace: "u-alice",
      repositories: [
        {
          status: "active",
          name: "project",
          displayName: "Research Notes",
          createdAtMs: 123,
          remoteUrl: "https://sync-staging.eidos.space/u-alice/project",
        },
      ],
    })
    await expect(
      client.provisionRepository("project", "Research Notes", "secret")
    ).resolves.toMatchObject({ created: true, repository: "project" })
    await expect(
      client.renameRepository("project", "Research Notes", "secret")
    ).resolves.toBeUndefined()
    await expect(client.usage("secret")).resolves.toEqual({
      usedBytes: 2_147_483_648,
      reservedBytes: 536_870_912,
      quotaBytes: 10_737_418_240,
      remainingBytes: 8_053_063_680,
    })
    expect(
      requests.every(({ url }) => url.startsWith(staging.syncRemoteOrigin))
    ).toBe(true)
    expect(requests.some(({ url }) => url.includes("secret"))).toBe(false)
    const provision = requests.find(({ init }) => init?.method === "PUT")
    expect(new Headers(provision?.init?.headers).get("Content-Type")).toBe(
      "application/json"
    )
    expect(provision?.init?.body).toBe(
      JSON.stringify({ display_name: "Research Notes" })
    )
    const rename = requests.find(({ init }) => init?.method === "PATCH")
    expect(new Headers(rename?.init?.headers).get("Content-Type")).toBe(
      "application/json"
    )
    expect(rename?.init?.body).toBe(
      JSON.stringify({ display_name: "Research Notes" })
    )
  })

  it("uses the stable repository key as a legacy display-name fallback", async () => {
    const client = new OfficialSyncClient(
      staging,
      vi.fn(async () =>
        Response.json({
          namespace: "u-alice",
          repositories: [
            {
              name: "legacy-repository",
              created_at: 123,
              remote_url:
                "https://sync-staging.eidos.space/u-alice/legacy-repository",
            },
          ],
        })
      )
    )

    await expect(client.listRepositories("secret")).resolves.toMatchObject({
      repositories: [
        {
          name: "legacy-repository",
          displayName: "legacy-repository",
        },
      ],
    })
  })

  it("rejects a production URL returned to the staging client", async () => {
    const client = new OfficialSyncClient(
      staging,
      vi.fn(async () =>
        Response.json({
          namespace: "u-alice",
          repositories: [
            {
              name: "project",
              created_at: 123,
              remote_url: "https://sync.eidos.space/u-alice/project",
            },
          ],
        })
      )
    )
    await expect(client.listRepositories("secret")).rejects.toThrow(
      "invalid repository entry"
    )
  })

  it("maps structured authentication, quota, and rate-limit failures", async () => {
    const unauthorized = new OfficialSyncClient(
      staging,
      vi.fn(async () => Response.json({}, { status: 401 }))
    )
    await expect(
      unauthorized.listRepositories("expired")
    ).rejects.toMatchObject({ code: "authentication-required", status: 401 })
    const quota = new OfficialSyncClient(
      staging,
      vi.fn(async () => Response.json({}, { status: 413 }))
    )
    await expect(quota.listRepositories("token")).rejects.toMatchObject({
      code: "quota-exceeded",
      status: 413,
    })
    const rateLimited = new OfficialSyncClient(
      staging,
      vi.fn(async () =>
        Response.json(
          {},
          {
            status: 429,
            headers: { "Retry-After": "7" },
          }
        )
      )
    )
    await expect(rateLimited.listRepositories("token")).rejects.toMatchObject({
      code: "rate-limited",
      status: 429,
      retryAfterMs: 7_000,
    })
  })

  it("rejects inconsistent storage usage", async () => {
    const client = new OfficialSyncClient(
      staging,
      vi.fn(async () =>
        Response.json({
          usedBytes: 8,
          reservedBytes: 1,
          quotaBytes: 10,
          remainingBytes: 10,
        })
      )
    )
    await expect(client.usage("secret")).rejects.toMatchObject({
      code: "invalid-response",
    })
  })

  it("caches validated discovery metadata within TTL and coalesces concurrent calls", async () => {
    let now = 1_000
    const fetchImpl = vi.fn(async () =>
      Response.json({
        service: "eidos-graft-remote",
        protocol: "graft-remote",
        version: 1,
        remote_url_template:
          staging.syncRemoteOrigin + "/{namespace}/{repository}",
        authentication: {
          scheme: "bearer",
          authority: staging.accountOrigin,
        },
      })
    )
    const client = new OfficialSyncClient(staging, fetchImpl, () => now)
    await Promise.all([client.discover(), client.discover(), client.discover()])
    expect(fetchImpl).toHaveBeenCalledTimes(1)

    now += 60_000
    await client.discover()
    expect(fetchImpl).toHaveBeenCalledTimes(1)

    now += 5 * 60_000
    await client.discover()
    expect(fetchImpl).toHaveBeenCalledTimes(2)
  })
})
