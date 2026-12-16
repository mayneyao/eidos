import {
  env,
  SELF,
  runDurableObjectAlarm,
  runInDurableObject,
} from "cloudflare:test"
import { describe, expect, it, vi } from "vitest"
import { gzipSync } from "node:zlib"
import { validateSourceBundle, FILE_DRIVER } from "../src/bundle"
import {
  validateFileVersion,
  prepareFileVersion,
  publishedFileUrl,
  fileViewHost,
  loadFileBundle,
  validateFilePublicationOrigin,
} from "../src/file"
import { probeStaticTarget } from "../src/static"
import type { SourceBundleManifest } from "../src/contracts"
import type { DomainRecord } from "../src/domains"
import { renderPublishedHtml } from "../src/html"
import { PublishTenant } from "../src/tenant"

it("rewrites HTML resources and retains only static document content", () => {
  const file = {
    role: "attachment" as const,
    path: "图 片.png",
    mediaType: "image/png",
    bytes: "1",
    sha256: "a".repeat(64),
  }
  const render = (source: string) =>
    renderPublishedHtml(source, [file], () => "/version/image")
  const document = render(
    '<style>img{width:50%}</style><picture><img src="图 片.png" onload="ignored"></picture><a href="./%E5%9B%BE%20%E7%89%87.png?v=1#photo">Original</a><form><button>Submit</button></form><script>ignored</script>'
  )
  expect(document).toContain('<img src="/version/image">')
  expect(document).toContain('href="/version/image?v=1#photo"')
  expect(document).toContain("img{width:50%}")
  expect(document).not.toMatch(/ignored|<form|Submit/)
  expect(() => render('<img src="different.png">')).toThrow(
    "undeclared local file"
  )
  expect(() => render("<h1>Title</h1>")).toThrow("unused attachments")
})

const encoder = new TextEncoder()
const source = encoder.encode("<gpx>staging fixture</gpx>")

it("reads the bound file relative to its directory without exposing other paths", async () => {
  const postMessage = vi.fn()
  const frame = { contentWindow: { postMessage }, srcdoc: "" }
  let receive!: (event: MessageEvent) => Promise<void>
  vi.stubGlobal("document", { querySelector: () => frame })
  vi.stubGlobal("window", {
    addEventListener: (_type: string, listener: typeof receive) => {
      receive = listener
    },
  })
  const fetchSource = vi.fn(async () => new Response(source))
  vi.stubGlobal("fetch", fetchSource)
  try {
    fileViewHost({
      frame: "fixture",
      url: "/source",
      path: "files/ride.gpx",
      name: "ride.gpx",
      size: source.length,
      mimeType: "application/gpx+xml",
      sha256: await hash(source),
    })
    const request = async (method: string, path: string) => {
      await receive({
        source: frame.contentWindow,
        data: {
          protocol: "eidos-plugin",
          apiVersion: 1,
          id: crypto.randomUUID(),
          method,
          params: { path, id: "watch" },
        },
      } as unknown as MessageEvent)
      return postMessage.mock.lastCall![0]
    }
    for (const path of ["ride.gpx", "./ride.gpx", "files/ride.gpx"]) {
      expect((await request("fs.readText", path)).result.text).toContain(
        "<gpx>"
      )
      expect((await request("fs.readBinary", path)).result.data).toBeTruthy()
      expect((await request("fs.stat", path)).result.name).toBe("ride.gpx")
      expect((await request("fs.url", path)).result.url).toMatch(/^data:/)
      expect((await request("fs.watch", path)).error).toBeUndefined()
      expect((await request("fs.writeText", path)).error.code).toBe(
        "PERMISSION_DENIED"
      )
      expect((await request("fs.list", path)).error.code).toBe(
        "PERMISSION_DENIED"
      )
    }
    for (const path of [
      "secret.gpx",
      "other/ride.gpx",
      "../ride.gpx",
      "/ride.gpx",
      "files/../ride.gpx",
    ]) {
      expect((await request("fs.readText", path)).error.code).toBe(
        "PERMISSION_DENIED"
      )
    }
    expect(fetchSource).toHaveBeenCalledTimes(1)
  } finally {
    vi.unstubAllGlobals()
  }
})
const hash = async (bytes: Uint8Array) =>
  Array.from(
    new Uint8Array(
      await crypto.subtle.digest("SHA-256", new Uint8Array(bytes))
    ),
    (b) => b.toString(16).padStart(2, "0")
  ).join("")
const fetchApi = (path: string, token: string, init: RequestInit = {}) =>
  SELF.fetch("https://publish.eidos.space" + path, {
    ...init,
    headers: {
      ...Object.fromEntries(new Headers(init.headers)),
      Authorization: "Bearer " + token,
    },
  })
const mutation = (body?: unknown, method = "POST"): RequestInit => ({
  method,
  headers: {
    "Idempotency-Key": crypto.randomUUID(),
    "Content-Type": "application/json",
  },
  ...(body === undefined ? {} : { body: JSON.stringify(body) }),
})
function pkg(options: { access?: string; api?: string; origin?: string } = {}) {
  return new Uint8Array(
    gzipSync(
      JSON.stringify({
        format: 2,
        manifest: {
          apiVersion: 1,
          id: "local.publish-test",
          name: "File test",
          version: "1.0.0",
          requires: { pluginApi: options.api ?? "3.0.0" },
          views: [
            {
              id: "view",
              title: "File test",
              entry: "./view.js",
              kind: "file",
              access: options.access ?? "read",
            },
          ],
          ...(options.origin
            ? { browser: { networkOrigins: [options.origin] } }
            : {}),
        },
        modules: {
          "./view.js":
            "export default async function(ctx,root){root.textContent=await ctx.capabilities.fs.readText(ctx.binding.file.path)}",
        },
      })
    )
  )
}
async function bundle(
  plugin?: Uint8Array,
  sourcePath = "files/ride.gpx"
): Promise<SourceBundleManifest> {
  return {
    spec: "eidos.publish/source-bundle@1",
    mediaType: "application/vnd.eidos.file",
    entrypoint: sourcePath,
    files: [
      {
        path: sourcePath,
        role: "entrypoint",
        mediaType: "application/gpx+xml",
        bytes: String(source.length),
        sha256: await hash(source),
      },
      ...(plugin
        ? [
            {
              path: "plugins/view.eidos-plugin",
              role: "plugin" as const,
              mediaType: "application/octet-stream",
              bytes: String(plugin.length),
              sha256: await hash(plugin),
            },
          ]
        : []),
    ],
    assetReferences: [],
    ...(plugin
      ? {
          presentation: {
            kind: "plugin-view" as const,
            pluginPath: "plugins/view.eidos-plugin",
            viewId: "view",
          },
        }
      : {}),
  }
}
async function upload(
  plugin?: Uint8Array,
  token = "standard-file-" + crypto.randomUUID(),
  slug = "file-" + crypto.randomUUID(),
  sourcePath = "files/ride.gpx",
  siteFiles?: string[]
) {
  const tenantResponse = await fetchApi("/api/tenant", token)
  expect(tenantResponse.status).toBe(200)
  const tenant = await tenantResponse.json<{
    publicSiteId: string
    canonicalHost: string
  }>()
  const stub = env.PUBLISH_TENANTS.getByName(tenant.publicSiteId)
  expect(
    (
      await fetchApi(
        "/api/publications/" + encodeURIComponent(slug),
        token,
        mutation({ visibility: "public" }, "PUT")
      )
    ).status
  ).toBe(201)
  const manifest = await bundle(plugin, sourcePath)
  if (siteFiles) {
    manifest.presentation = { kind: "site" }
    manifest.files[0]!.mediaType = "text/html"
    for (const path of siteFiles)
      manifest.files.push({ ...manifest.files[0]!, path, role: "attachment" })
  }
  manifest.files.sort((a, b) =>
    a.path < b.path ? -1 : a.path > b.path ? 1 : 0
  )
  const begin = await fetchApi(
    "/api/publications/" + encodeURIComponent(slug) + "/versions",
    token,
    mutation({
      driver: { id: FILE_DRIVER.id, version: "1.0" },
      manifest,
      activate: false,
    })
  )
  expect(begin.status, await begin.clone().text()).toBe(201)
  const { versionId } = await begin.json<{ versionId: string }>()
  for (const bytes of plugin ? [source, plugin] : [source]) {
    const digest = await hash(bytes)
    const response = await fetchApi(
      "/api/publications/" +
        encodeURIComponent(slug) +
        "/versions/" +
        versionId +
        "/objects/" +
        digest,
      token,
      {
        method: "PUT",
        headers: {
          "Idempotency-Key": crypto.randomUUID(),
          "Content-Length": String(bytes.length),
          "X-Eidos-Content-SHA256": digest,
        },
        body: new Uint8Array(bytes),
      }
    )
    expect(response.status, await response.clone().text()).toBe(200)
  }
  expect(
    (
      await fetchApi(
        "/api/publications/" +
          encodeURIComponent(slug) +
          "/versions/" +
          versionId +
          "/complete",
        token,
        mutation()
      )
    ).status
  ).toBe(200)
  const status = await stub.getVersionStatus(slug, versionId)
  if (!status.ok) throw new Error(status.error.message)
  return { slug, token, tenant, stub, version: status.value, manifest }
}
async function activate(data: Awaited<ReturnType<typeof upload>>) {
  const { stub, version, tenant, slug, token } = data
  await stub.beginValidation(version.versionId)
  await stub.recordValidation(
    version.versionId,
    await validateFileVersion(env, tenant.publicSiteId, version)
  )
  const prepared = await prepareFileVersion(
    env,
    stub,
    tenant.publicSiteId,
    slug,
    version
  )
  await probeStaticTarget(env, prepared.target, prepared.artifact)
  const ready = await stub.markReady(
    version.versionId,
    prepared.target,
    prepared.targetSha256,
    prepared.readyReceipt
  )
  expect(ready.ok).toBe(true)
  const response = await fetchApi(
    "/api/publications/" +
      encodeURIComponent(slug) +
      "/versions/" +
      version.versionId +
      "/activate",
    token,
    mutation()
  )
  expect(response.status, await response.clone().text()).toBe(200)
}
describe("File publications", () => {
  it("empties only the confirmed trash generations and accounts for shared file bytes", async () => {
    const token = "standard-trash-" + crypto.randomUUID()
    const first = await upload(undefined, token, "first")
    const second = await upload(undefined, token, "second")
    await activate(first)
    await activate(second)
    const unpublish = (slug: string) =>
      fetchApi(
        "/api/publications/" + slug,
        token,
        mutation(undefined, "DELETE")
      )
    const list = async () =>
      (await fetchApi("/api/site-addresses", token)).json<{
        storage: { usedBytes: string }
        trash: {
          totalBytes: number
          items: Array<{
            slug: string
            eventId: string
            bytes: number
            deleting: boolean
          }>
        }
      }>()
    const purge = (events: string[], owner = token) =>
      fetchApi("/api/publish-trash/purge", owner, mutation({ events }))
    const summary = await (
      await fetchApi("/api/site-addresses", token)
    ).json<{ publications: Array<{ format: string }> }>()
    expect(summary.publications.map((pub) => pub.format)).toEqual([
      "download",
      "download",
    ])
    expect((await unpublish("first")).ok).toBe(true)
    const initial = (await list()).trash.items[0]!
    expect(
      (
        await (
          await purge([initial.eventId], "standard-trash-other")
        ).json<{ skipped: number }>()
      ).skipped
    ).toBe(1)
    expect(
      (
        await fetchApi(
          "/api/publications/first/versions/" +
            first.version.versionId +
            "/activate",
          token,
          mutation()
        )
      ).ok
    ).toBe(true)
    expect(
      (await (await purge([initial.eventId])).json<{ skipped: number }>())
        .skipped
    ).toBe(1)
    expect((await unpublish("first")).ok).toBe(true)
    expect((await unpublish("second")).ok).toBe(true)
    const both = await list()
    expect(both.trash.items).toHaveLength(2)
    expect(both.trash.totalBytes).toBe(Number(both.storage.usedBytes))
    expect(
      both.trash.totalBytes -
        both.trash.items.reduce((sum, i) => sum + i.bytes, 0)
    ).toBe(source.byteLength)
    const firstEvent = both.trash.items.find((i) => i.slug === "first")!.eventId
    expect((await purge([firstEvent])).status).toBe(202)
    await runDurableObjectAlarm(first.stub)
    const left = await list()
    expect(left.trash.items.map((i) => i.slug)).toEqual(["second"])
    expect(Number(left.storage.usedBytes)).toBeGreaterThanOrEqual(
      source.byteLength
    )
    const lastEvent = left.trash.items[0]!.eventId
    expect((await purge([firstEvent, lastEvent])).status).toBe(202)
    await runDurableObjectAlarm(first.stub)
    const empty = await list()
    expect(empty.trash.items).toHaveLength(0)
    expect(empty.storage.usedBytes).toBe("0")
  })
  it("mounts only the selected public Site on a verified custom hostname", async () => {
    const site = await upload(
      undefined,
      "pro-token",
      "sites/docs",
      "index.html",
      ["guide/index.html"]
    )
    const hostname = "docs.example.com"
    const add = (sitePublicationId: string, token = site.token) =>
      fetchApi(
        "/api/domains",
        token,
        mutation({ action: "add", hostname, sitePublicationId })
      )
    const id = site.version.publicationId
    expect((await add(id)).status).toBe(400)
    await activate(site)
    expect((await add(id, "standard-other-site-owner")).status).toBe(400)
    const other = await upload(undefined, site.token, "other")
    await activate(other)
    expect((await add(other.version.publicationId)).status).toBe(400)
    const added = await add(id)
    expect(added.status).toBe(200)
    const { domain, sites } = await added.json<{
      domain: DomainRecord
      sites: Array<{ publicationId: string; slug: string }>
    }>()
    expect(sites).toEqual([{ publicationId: id, slug: site.slug }])
    expect((await SELF.fetch("https://" + hostname)).status).toBe(404)
    await runInDurableObject(
      env.PUBLISH_DOMAINS.getByName(hostname),
      async (_instance, state) => {
        await state.storage.put("domain", {
          ...domain,
          state: "active",
          verifiedUntil: Date.now() + 86400000,
        })
      }
    )
    const origin = "https://" + hostname
    expect((await SELF.fetch(origin)).status).toBe(200)
    expect((await SELF.fetch(origin + "/guide/")).status).toBe(200)
    expect((await SELF.fetch(origin + "/other")).status).toBe(404)
    const listing = await (
      await fetchApi("/api/site-addresses", site.token)
    ).json<{
      fileHost: string
      publications: Array<{ slug: string; url: string }>
    }>()
    expect(listing.fileHost).toBe(site.tenant.canonicalHost)
    expect(listing.publications.find((p) => p.slug === site.slug)?.url).toBe(
      origin + "/"
    )
    expect(
      (
        await fetchApi(
          "/api/publications/" + encodeURIComponent(site.slug) + "/access",
          site.token,
          mutation({ mode: "private" }, "PUT")
        )
      ).ok
    ).toBe(true)
    expect((await SELF.fetch(origin)).status).toBe(404)
  })
  it("switches the complete site on its own hostname and enforces current access", async () => {
    const token = "pro-token"
    const slug = "sites/mayne-blog"
    const data = await upload(undefined, token, slug, "index.html", [
      "posts/index.html",
      "about.html",
      "both.html",
      "both/index.html",
      "中文/index.html",
      "assets/图.png",
    ])
    const { siteHostname } = await import("../src/hostnames")
    const origin =
      "https://" + siteHostname(data.tenant.publicSiteId, slug, env)
    expect((await SELF.fetch(origin)).status).toBe(404)
    await activate(data)
    for (const [from, to] of [
      ["/index.html", "/"],
      ["/posts", "/posts/"],
      ["/posts/index.html", "/posts/"],
      ["/中文/index.html", "/中文/"],
      ["/about.html", "/about"],
      ["/about/", "/about"],
      ["/both.html", "/both"],
      ["/both/index.html", "/both/"],
    ]) {
      for (const method of ["GET", "HEAD"]) {
        const response = await SELF.fetch(origin + from + "?q=1", {
          method,
          redirect: "manual",
        })
        expect(response.status).toBe(308)
        expect(response.headers.get("location")).toBe(
          new URL(to + "?q=1", origin).href
        )
      }
    }
    for (const path of [
      "/",
      "/posts/",
      "/assets/图.png",
      "/about",
      "/both",
      "/both/",
    ]) {
      const result = await SELF.fetch(origin + path, { redirect: "manual" })
      expect(result.status).toBe(200)
      expect(await result.text()).toBe(new TextDecoder().decode(source))
    }
    const updated = await upload(undefined, token, slug, "index.html", [
      "new.html",
    ])
    expect((await SELF.fetch(origin + "/new.html")).status).toBe(404)
    await activate(updated)
    expect((await SELF.fetch(origin + "/posts/")).status).toBe(404)
    expect(
      (await SELF.fetch(origin + "/posts/index.html", { redirect: "manual" }))
        .status
    ).toBe(404)
    expect(
      (await SELF.fetch(origin + "/posts", { redirect: "manual" })).status
    ).toBe(404)
    expect((await SELF.fetch(origin + "/new.html")).status).toBe(200)
    expect((await SELF.fetch(origin + "/blog.eidos")).status).toBe(404)
    const change = await fetchApi(
      "/api/publications/" + encodeURIComponent(slug) + "/access",
      token,
      mutation({ mode: "private" }, "PUT")
    )
    expect(change.ok).toBe(true)
    expect((await SELF.fetch(origin + "/new.html")).status).toBe(404)
  })
  it("serves the active index.html at the root with the same access policy", async () => {
    const data = await upload(pkg(), "pro-token", "index.html")
    const root = "https://" + data.tenant.canonicalHost + "/"
    expect((await SELF.fetch(root)).status).toBe(404)
    await activate(data)
    const page = await SELF.fetch(root, { redirect: "manual" })
    expect(page.status).toBe(200)
    expect(page.headers.get("location")).toBeNull()
    expect(await page.text()).toBe(
      await (await SELF.fetch(root + "index.html")).text()
    )
    expect((await SELF.fetch(root, { method: "HEAD" })).status).toBe(200)
    expect((await SELF.fetch(root + "missing/")).status).toBe(404)
    const update = await fetchApi(
      "/api/publications/index.html/access",
      data.token,
      mutation({ mode: "password", password: "test-password-1234" }, "PUT")
    )
    expect(update.status).toBe(200)
    expect((await SELF.fetch(root)).status).toBe(401)
    const unlock = await SELF.fetch(root + "_eidos/password", {
      method: "POST",
      redirect: "manual",
      body: new URLSearchParams({
        slug: "index.html",
        password: "test-password-1234",
      }),
    })
    expect(unlock.headers.get("location")).toBe("/")
  })
  it("publishes nested Unicode paths independently from the bound source and protects them with passwords", async () => {
    const slug = "运动/2026/今日 骑行(1).gpx"
    const data = await upload(pkg(), "pro-token", slug, "轨迹/原始.gpx")
    await activate(data)
    const origin = "https://" + data.tenant.canonicalHost
    const url = origin + "/" + slug.split("/").map(encodeURIComponent).join("/")
    const page = await SELF.fetch(url)
    expect(page.status).toBe(200)
    expect(await page.text()).toContain("轨迹/原始.gpx")
    const direct =
      origin +
      publishedFileUrl(
        slug,
        data.version.versionId,
        data.manifest.files.find((file) => file.role === "entrypoint")!.sha256,
        data.manifest.entrypoint
      )
    expect((await SELF.fetch(direct)).status).toBe(200)
    const updated = await fetchApi(
      "/api/publications/" + encodeURIComponent(slug) + "/access",
      data.token,
      mutation({ mode: "password", password: "test-password-1234" }, "PUT")
    )
    expect(updated.status).toBe(200)
    expect((await SELF.fetch(url)).status).toBe(401)
    expect((await SELF.fetch(direct)).status).toBe(404)
    const unlock = await SELF.fetch(origin + "/_eidos/password", {
      method: "POST",
      redirect: "manual",
      body: new URLSearchParams({ slug, password: "test-password-1234" }),
    })
    expect(unlock.status).toBe(303)
    expect(unlock.headers.get("location")).toBe(
      "/" + slug.split("/").map(encodeURIComponent).join("/")
    )
    const cookie = unlock.headers.get("set-cookie")!.split(";")[0]!
    expect((await SELF.fetch(url, { headers: { cookie } })).status).toBe(200)
    expect((await SELF.fetch(direct, { headers: { cookie } })).status).toBe(200)
  })
  it("binds named subdomains to an online site, switches primary and preserves its default address", async () => {
    const token = "standard-alias-" + crypto.randomUUID()
    const slug = "sites/stable"
    const api = (name: string, method = "PUT", extra = "") =>
      fetchApi(
        "/api/site-addresses/" +
          name +
          "?site=" +
          encodeURIComponent(slug) +
          extra,
        token,
        { method }
      )
    const list = async () =>
      (await fetchApi("/api/site-addresses", token)).json<{
        addresses: Array<{
          hostname: string
          generated: boolean
          name: string
          generation: string
          primary: boolean
        }>
        publications: Array<{ url: string }>
      }>()
    expect((await api("short-name")).status).toBe(409)
    const data = await upload(undefined, token, slug, "index.html", [
      "about.html",
    ])
    expect((await api("short-name")).status).toBe(409)
    await activate(data)
    const original = (await list()).addresses[0]!
    expect(original.generated).toBe(true)
    expect((await api("short-name")).status).toBe(200)
    const other = await upload(
      undefined,
      "standard-other-" + crypto.randomUUID(),
      slug,
      "index.html",
      []
    )
    await activate(other)
    expect(
      (
        await fetchApi(
          "/api/site-addresses/short-name?site=" + encodeURIComponent(slug),
          other.token,
          { method: "PUT" }
        )
      ).status
    ).toBe(409)
    expect((await api("second-name")).status).toBe(200)
    const state = await list()
    const alias = state.addresses.find((a) => a.name === "second-name")!
    expect(state.publications[0]?.url).toBe("https://" + alias.hostname + "/")
    for (const address of state.addresses)
      expect(
        (await SELF.fetch("https://" + address.hostname + "/about.html")).status
      ).toBe(200)
    expect(
      (
        await api(
          original.name,
          "PATCH",
          "&default=1&generation=" + original.generation
        )
      ).status
    ).toBe(200)
    expect((await list()).publications[0]?.url).toBe(
      "https://" + original.hostname + "/"
    )
    expect(
      (await api(alias.name, "PATCH", "&generation=" + alias.generation)).status
    ).toBe(200)
    expect(
      (await api(alias.name, "DELETE", "&generation=" + alias.generation))
        .status
    ).toBe(200)
    expect((await list()).publications[0]?.url).toBe(
      "https://" + original.hostname + "/"
    )
    expect((await SELF.fetch("https://" + alias.hostname + "/")).status).toBe(
      404
    )
    expect(
      (await api(original.name, "DELETE", "&generation=" + original.generation))
        .status
    ).toBe(409)
    const attempts = await Promise.all(
      [
        "third-name",
        "fourth-name",
        "fifth-name",
        "sixth-name",
        "seventh-name",
      ].map((n) => api(n))
    )
    expect(attempts.map((r) => r.status).sort()).toEqual([
      200, 200, 200, 200, 409,
    ])
  })
  it("preserves a legacy short site's identity and gives it a permanent default", async () => {
    const data = await upload(
      undefined,
      "standard-legacy-" + crypto.randomUUID(),
      "sites/legacy",
      "index.html",
      []
    )
    await activate(data)
    const migrated = await runInDurableObject(
      data.stub,
      async (_instance, state) => {
        state.storage.sql.exec(
          "DROP TABLE site_alias; DELETE FROM publish_schema_migrations WHERE version=16; UPDATE site_address SET kind='short' WHERE name='legacy';"
        )
        return (await new PublishTenant(state, env).siteAddresses()).slots
      }
    )
    expect(migrated.filter((s) => s.slug === "sites/legacy")).toHaveLength(2)
    expect(migrated.find((s) => s.primaryAddress)?.kind).toBe("short")
    expect(migrated.find((s) => s.kind === "generated")?.generation).toBe(
      migrated.find((s) => s.kind === "short")?.generation
    )
  })
  it("serves a Free site at its permanent address and rejects named subdomains", async () => {
    const token = "free-site-" + crypto.randomUUID()
    const data = await upload(
      undefined,
      token,
      "sites/free-site",
      "index.html",
      ["about.html"]
    )
    await activate(data)
    const state = await (
      await fetchApi("/api/site-addresses", token)
    ).json<{ limit: number; addresses: Array<{ hostname: string }> }>()
    expect(state.limit).toBe(0)
    const home = "https://" + state.addresses[0]!.hostname + "/"
    expect((await SELF.fetch(home)).status).toBe(200)
    expect(
      (
        await fetchApi(
          "/api/site-addresses/free-name?site=sites/free-site",
          token,
          { method: "PUT" }
        )
      ).status
    ).toBe(403)
    await fetchApi(
      "/api/publications/sites%2Ffree-site",
      token,
      mutation(undefined, "DELETE")
    )
    expect((await SELF.fetch(home)).status).toBe(404)
    await activate(
      await upload(undefined, token, "sites/free-site", "index.html", [
        "new.html",
      ])
    )
    expect((await SELF.fetch(home + "new.html")).status).toBe(200)
  })

  it("streams the original file from its stable URL, supports ranges and HEAD", async () => {
    const data = await upload()
    await activate(data)
    const url = "https://" + data.tenant.canonicalHost + "/" + data.slug
    const response = await SELF.fetch(url)
    expect(response.status).toBe(200)
    expect(response.headers.get("content-disposition")).toContain("attachment")
    expect(response.headers.get("content-disposition")).toContain("ride.gpx")
    expect(await response.text()).toBe(decoder(source))
    expect(
      (await SELF.fetch(url, { method: "HEAD" })).headers.get("content-length")
    ).toBe(String(source.length))
    const range = await SELF.fetch(url, { headers: { Range: "bytes=0-4" } })
    expect(range.status).toBe(206)
    expect(await range.text()).toBe("<gpx>")
  })
  it("binds the plugin to the version without a public package download", async () => {
    const data = await upload(pkg())
    await activate(data)
    await runInDurableObject(data.stub, (_instance, state) => {
      state.storage.sql.exec(
        "UPDATE publication_version SET file_presentation=NULL WHERE version_id=?",
        data.version.versionId
      )
    })
    const summary = await (
      await fetchApi("/api/site-addresses", data.token)
    ).json<{ publications: Array<{ slug: string; format: string }> }>()
    expect(
      summary.publications.find((pub) => pub.slug === data.slug)?.format
    ).toBe("plugin-view")
    const response = await SELF.fetch(
      "https://" + data.tenant.canonicalHost + "/" + data.slug
    )
    expect(response.status).toBe(200)
    const html = await response.text()
    expect(html).toContain('href="/_eidos/publish-brand.v5.css"')
    expect(html).toContain('class="eidos-publish-brand-footer"')
    const styleDirective = response.headers
      .get("content-security-policy")!
      .split(";")
      .map((directive) => directive.trim())
      .find((directive) => directive.startsWith("style-src "))!
    expect(styleDirective.split(/\s+/)).toContain("'self'")
    expect(html).toContain('sandbox="allow-scripts"')
    expect(html).not.toContain('sandbox="allow-scripts allow-same-origin"')
    expect(html).toContain("Only the published file is available")
    const plugin = data.manifest.files[1]!
    const download = await SELF.fetch(
      "https://" +
        data.tenant.canonicalHost +
        publishedFileUrl(
          data.slug,
          data.version.versionId,
          plugin.sha256,
          plugin.path
        )
    )
    expect(download.status).toBe(404)
  })
  it("checks authorization on the file itself after access changes", async () => {
    const data = await upload(undefined, "pro-token")
    await activate(data)
    const direct =
      "https://" +
      data.tenant.canonicalHost +
      publishedFileUrl(
        data.slug,
        data.version.versionId,
        data.manifest.files[0]!.sha256,
        data.manifest.entrypoint
      )
    expect((await SELF.fetch(direct)).status).toBe(200)
    const updated = await fetchApi(
      "/api/publications/" + data.slug + "/access",
      data.token,
      mutation({ mode: "password", password: "test-password-1234" }, "PUT")
    )
    expect(updated.status).toBe(200)
    expect((await SELF.fetch(direct)).status).toBe(404)
  })
  it("rechecks a stored plugin View when its allowed network origin becomes the publication origin", async () => {
    const data = await upload(pkg({ origin: "https://notes.example.com" }))
    await activate(data)
    const stored = await loadFileBundle(env, data.version)
    await expect(
      validateFilePublicationOrigin(
        env,
        data.tenant.publicSiteId,
        stored,
        "notes.example.com"
      )
    ).rejects.toThrow("plugin_publication_origin_forbidden")
    await expect(
      validateFilePublicationOrigin(
        env,
        data.tenant.publicSiteId,
        stored,
        "other.example.com"
      )
    ).resolves.toBeUndefined()
  })
  it.each([
    { access: "write" },
    { api: "3.1.0" },
    { origin: "https://eidos.space" },
  ])("rejects unsupported or privileged plugin Views %j", async (options) => {
    const data = await upload(pkg(options))
    await expect(
      validateFileVersion(env, data.tenant.publicSiteId, data.version)
    ).rejects.toThrow()
  })
  it("validates dependency membership and includes View selection in the fingerprint", async () => {
    const manifest = await bundle(pkg())
    const first = await validateSourceBundle(manifest, {
      maxObjectBytes: "1073741824",
      maxEidosFileBytes: "1073741824",
    })
    const second = await validateSourceBundle(
      {
        ...manifest,
        presentation: { ...manifest.presentation, viewId: "other" },
      },
      { maxObjectBytes: "1073741824", maxEidosFileBytes: "1073741824" }
    )
    expect(first.manifestSha256).not.toBe(second.manifestSha256)
    await expect(
      validateSourceBundle(
        { ...manifest, presentation: undefined },
        { maxObjectBytes: "1073741824", maxEidosFileBytes: "1073741824" }
      )
    ).rejects.toThrow()
  })
})
function decoder(bytes: Uint8Array) {
  return new TextDecoder().decode(bytes)
}
