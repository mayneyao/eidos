import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises"
import os from "node:os"
import path from "node:path"

import { describe, expect, it, vi, afterEach } from "vitest"
import { EIDOS_LITE_SERVICE_ENVIRONMENTS } from "../../shared/service-environment"
import type { SpaceSession } from "../space/space-session"

import {
  EidosPublishEngine,
  collectCliArguments,
  observePublishSource,
  parsePublishProgress,
  publishCliArguments,
  requiredPublicationBindingsRequest,
  requiredPublishCollectRequest,
  requiredPublishRequest,
  parsePublishAccountStatus,
} from "./publish-engine"

describe("Eidos Publish engine boundary", () => {
  it("accepts named site folders under the Space and rejects hidden or escaping paths", () => {
    const request = {
      requestId: "019abcde-1234-7abc-8abc-123456789abc",
      relativePath: "blog/public",
      site: true,
      slug: "sites/blog",
      accessMode: "unchanged",
      branding: "unchanged",
    }
    expect(requiredPublishRequest(request)).toMatchObject({
      site: true,
      relativePath: "blog/public",
    })
    for (const relativePath of [
      "../public",
      ".private/public",
      "blog/.hidden",
      "/public",
    ]) {
      expect(() =>
        requiredPublishRequest({ ...request, relativePath })
      ).toThrow()
    }
  })
  it("keeps existing Markdown file names outside preview source-path restrictions", () => {
    const args = publishCliArguments(
      {
        requestId: "019abcde-1234-7abc-8abc-123456789abc",
        relativePath: "Notes/100% complete.md",
        slug: "complete",
        accessMode: "unchanged",
        branding: "unchanged",
      },
      "/tmp/note.md",
      "/Notes",
      "https://publish.eidos.space"
    )
    expect(args).not.toContain("--source-path")
  })
  it("passes ordinary files, plugin Views and paths to production account access", async () => {
    const account = {
      accountAccessToken: vi
        .fn()
        .mockRejectedValue(new Error("test account unavailable")),
      accountSubject: vi.fn(),
    }
    const engine = new EidosPublishEngine(
      EIDOS_LITE_SERVICE_ENVIRONMENTS.production,
      account
    )
    const resolveUserPath = vi.fn()
    const session = { resolveUserPath } as unknown as SpaceSession
    for (const input of [
      { relativePath: "ride.gpx", slug: "ride" },
      { relativePath: "note.md", slug: "notes/note.md" },
      {
        relativePath: "note.md",
        slug: "note",
        pluginView: { hash: "a".repeat(64), viewId: "main" },
      },
    ]) {
      const result = await engine.publish(
        session,
        {
          requestId: "019abcde-1234-7abc-8abc-123456789abc",
          accessMode: "unchanged",
          branding: "unchanged",
          ...input,
        },
        vi.fn()
      )
      expect(result).toMatchObject({
        ok: false,
        failure: { message: "test account unavailable" },
      })
    }
    expect(account.accountAccessToken).toHaveBeenCalledTimes(3)
    expect(account.accountSubject).toHaveBeenCalledTimes(3)
    expect(resolveUserPath).not.toHaveBeenCalled()
  })
  afterEach(() => vi.unstubAllGlobals())
  const identity = {
    sub: "test-user",
    publish_access: {
      version: 1,
      service: "eidos_publish",
      state: "active",
      plan: "free",
      privatePublications: false,
      removeBranding: false,
      maxStorageBytes: "104857600",
    },
  }
  it("projects only UI capabilities and uses the configured account environment", () => {
    const status = parsePublishAccountStatus(
      identity,
      EIDOS_LITE_SERVICE_ENVIRONMENTS.staging
    )
    expect(status).toMatchObject({
      plan: "free",
      accountUrl:
        "https://staging.eidos.space/account?tab=publish&view=resources",
      pricingUrl: "https://staging.eidos.space/pricing#publish",
      activeSlugs: null,
    })
    expect(status).not.toHaveProperty("sub")
    expect(() =>
      parsePublishAccountStatus(
        { publish_access: { ...identity.publish_access, plan: "unknown" } },
        EIDOS_LITE_SERVICE_ENVIRONMENTS.staging
      )
    ).toThrow()
  })
  it("reads Publish usage without exposing the OAuth token to the renderer", async () => {
    const fetchMock = vi.fn(async (url: URL | RequestInfo) => {
      if (String(url).endsWith("/api/publish/userinfo"))
        return Response.json(identity)
      return Response.json({
        canonicalHost: "example-staging.eidos.ink",
        storage: { usedBytes: "123" },
        publications: [
          { slug: "report", currentVersionId: "v1" },
          { slug: "draft", currentVersionId: null },
        ],
      })
    })
    vi.stubGlobal("fetch", fetchMock)
    const engine = new EidosPublishEngine(
      EIDOS_LITE_SERVICE_ENVIRONMENTS.staging,
      {
        accountAccessToken: async () => "test-token",
        accountSubject: async () => "test-user",
      }
    )
    expect(await engine.getAccountStatus()).toMatchObject({
      fileHost: "example-staging.eidos.ink",
      activeSlugs: ["report"],
      usedStorageBytes: "123",
    })
    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(fetchMock.mock.calls.map(([url]) => String(url))).toEqual([
      "https://staging.eidos.space/api/publish/userinfo",
      "https://publish-staging.eidos.space/api/tenant",
    ])
    fetchMock.mockImplementation(async () =>
      Response.json({
        ...identity,
        publish_access: { ...identity.publish_access, state: "blocked" },
      })
    )
    expect(await engine.getAccountStatus()).toMatchObject({
      state: "blocked",
      activeSlugs: null,
    })
    expect(fetchMock).toHaveBeenCalledTimes(3)
  })
  it("does not expose an automatic background Form collector", () => {
    expect("setActiveCollectorSource" in EidosPublishEngine.prototype).toBe(
      false
    )
  })

  it("accepts a bounded password request without putting the secret in arguments", () => {
    expect(
      requiredPublishRequest({
        requestId: "019abcde-1234-7abc-8abc-123456789abc",
        relativePath: "Projects/demo.eidos",
        slug: "my-demo",
        accessMode: "password",
        branding: "hide",
        password: "correct horse",
      })
    ).toMatchObject({
      slug: "my-demo",
      accessMode: "password",
      branding: "hide",
    })
  })

  it("rejects unsafe slugs, paths, and passwords", () => {
    for (const request of [
      {
        requestId: "019abcde-1234-7abc-8abc-123456789abc",
        relativePath: "demo.eidos",
        slug: "../demo",
        accessMode: "public",
        branding: "unchanged",
      },
      {
        requestId: "019abcde-1234-7abc-8abc-123456789abc",
        relativePath: "../notes.txt",
        slug: "notes",
        accessMode: "public",
        branding: "unchanged",
      },
      {
        requestId: "019abcde-1234-7abc-8abc-123456789abc",
        relativePath: "demo.eidos",
        slug: "demo",
        accessMode: "password",
        branding: "unchanged",
        password: "short",
      },
      {
        requestId: "019abcde-1234-7abc-8abc-123456789abc",
        relativePath: "demo.eidos",
        slug: "demo",
        accessMode: "password",
        branding: "unchanged",
        password: "🔐".repeat(65),
      },
    ]) {
      expect(() => requiredPublishRequest(request)).toThrow()
    }
  })

  it("accepts an ordinary file with a pinned View and passes only the host package path", () => {
    const request = requiredPublishRequest({
      requestId: "019abcde-1234-7abc-8abc-123456789abc",
      relativePath: "Tracks/ride.gpx",
      slug: "ride",
      accessMode: "unchanged",
      branding: "unchanged",
      pluginView: { hash: "a".repeat(64), viewId: "map" },
    })
    expect(
      publishCliArguments(
        request,
        "/tmp/ride.gpx",
        "/Tracks",
        "https://publish-staging.eidos.space",
        undefined,
        undefined,
        "/tmp/view.eidos-plugin"
      )
    ).toEqual(
      expect.arrayContaining([
        "--source-path",
        "Tracks/ride.gpx",
        "--plugin",
        "/tmp/view.eidos-plugin",
        "--plugin-view",
        "map",
      ])
    )
    expect(() =>
      requiredPublishRequest({
        ...request,
        pluginView: { hash: "../secret", viewId: "map" },
      })
    ).toThrow()
  })

  it("accepts Markdown documents as Publish sources", () => {
    for (const relativePath of ["notes.md", "docs/guide.markdown"]) {
      expect(
        requiredPublishRequest({
          requestId: "019abcde-1234-7abc-8abc-123456789abc",
          relativePath,
          slug: "notes",
          accessMode: "public",
          branding: "unchanged",
        })
      ).toMatchObject({ relativePath })
    }
  })

  it("requires account identity before limiting a Form to one response", () => {
    const request = {
      requestId: "019abcde-1234-7abc-8abc-123456789abc",
      relativePath: "feedback.eidos",
      slug: "feedback",
      accessMode: "public",
      branding: "unchanged",
      formView: "view-1",
    }
    expect(
      requiredPublishRequest({
        ...request,
        formRespondentAccess: "signed_in",
        formAllowMultipleResponses: false,
      })
    ).toMatchObject({
      formRespondentAccess: "signed_in",
      formAllowMultipleResponses: false,
    })
    expect(() =>
      requiredPublishRequest({
        ...request,
        formRespondentAccess: "anyone",
        formAllowMultipleResponses: false,
      })
    ).toThrow("Invalid published Form response access")
  })

  it("counts password Unicode scalars instead of UTF-16 code units", () => {
    expect(
      requiredPublishRequest({
        requestId: "019abcde-1234-7abc-8abc-123456789abc",
        relativePath: "demo.eidos",
        slug: "demo",
        accessMode: "password",
        branding: "unchanged",
        password: "🔐".repeat(8),
      })
    ).toMatchObject({ accessMode: "password" })
  })

  it("parses only bounded structured progress events", () => {
    expect(
      parsePublishProgress(
        "request-1",
        JSON.stringify({
          type: "publish-progress",
          kind: "bytes",
          label: "uploading source",
          currentBytes: "32",
          totalBytes: "128",
          percent: 25,
        })
      )
    ).toEqual({
      requestId: "request-1",
      kind: "bytes",
      label: "uploading source",
      currentBytes: "32",
      totalBytes: "128",
      percent: 25,
    })
    expect(parsePublishProgress("request-1", "publish: 25%")).toBeNull()
  })

  it("accepts only an Eidos File and lowercase publication UUID for Collect", () => {
    expect(
      requiredPublishCollectRequest({
        requestId: "019abcde-1234-7abc-8abc-123456789abc",
        relativePath: "feedback.eidos",
        publicationId: "7300a083-df92-49d8-945d-1e0bae0eac18",
      })
    ).toMatchObject({ relativePath: "feedback.eidos" })
    expect(() =>
      requiredPublishCollectRequest({
        requestId: "019abcde-1234-7abc-8abc-123456789abc",
        relativePath: "feedback.md",
        publicationId: "7300A083-DF92-49D8-945D-1E0BAE0EAC18",
      })
    ).toThrow()
  })

  it("accepts only a bounded optional source path when listing bindings", () => {
    expect(requiredPublicationBindingsRequest(undefined)).toEqual({})
    expect(
      requiredPublicationBindingsRequest({ relativePath: "docs/demo.eidos" })
    ).toEqual({ relativePath: "docs/demo.eidos" })
    expect(() =>
      requiredPublicationBindingsRequest({ relativePath: "demo.eidos\n" })
    ).toThrow()
    expect(() =>
      requiredPublicationBindingsRequest({ unexpected: true })
    ).toThrow()
  })

  it("reuses a Collector generation without passing a credential in argv", () => {
    expect(
      collectCliArguments(
        "/tmp/form.eidos",
        "/tmp",
        "7300a083-df92-49d8-945d-1e0bae0eac18",
        "eidos-lite-12345678901234567890123456789012",
        "https://publish-staging.eidos.space",
        7
      )
    ).toEqual([
      "--json",
      "collect",
      "/tmp/form.eidos",
      "--publication",
      "7300a083-df92-49d8-945d-1e0bae0eac18",
      "--publish-origin",
      "https://publish-staging.eidos.space",
      "--attachment-root",
      "/tmp",
      "--collector-id",
      "eidos-lite-12345678901234567890123456789012",
      "--collector-generation",
      "7",
    ])
  })

  it("includes client environment metadata in publish CLI arguments", () => {
    const args = publishCliArguments(
      {
        requestId: "019abcde-1234-7abc-8abc-123456789abc",
        relativePath: "notes.md",
        slug: "my-notes",
        accessMode: "public",
        branding: "unchanged",
      },
      "/tmp/snapshot.md",
      "/tmp",
      "https://publish.eidos.space",
      undefined,
      {
        name: "Eidos Lite",
        version: "0.11.0",
        platform: "darwin",
        arch: "arm64",
        osRelease: "24.1.0",
      }
    )
    expect(args).toContain("--client-metadata-json")
    const metadataIndex = args.indexOf("--client-metadata-json")
    expect(metadataIndex).toBeGreaterThan(-1)
    expect(JSON.parse(args[metadataIndex + 1]!)).toEqual({
      name: "Eidos Lite",
      version: "0.11.0",
      platform: "darwin",
      arch: "arm64",
      osRelease: "24.1.0",
    })
  })

  it("defaults client environment metadata if not explicitly provided", () => {
    const args = publishCliArguments(
      {
        requestId: "019abcde-1234-7abc-8abc-123456789abc",
        relativePath: "notes.md",
        slug: "my-notes",
        accessMode: "public",
        branding: "unchanged",
      },
      "/tmp/snapshot.md",
      "/tmp",
      "https://publish.eidos.space"
    )
    expect(args).toContain("--client-metadata-json")
    const metadataIndex = args.indexOf("--client-metadata-json")
    const parsed = JSON.parse(args[metadataIndex + 1]!)
    expect(parsed.name).toBe("Eidos Lite")
    expect(typeof parsed.version).toBe("string")
    expect(parsed.platform).toBe(process.platform)
    expect(parsed.arch).toBe(process.arch)
    expect(parsed.osRelease).toBe(os.release())
  })

  it("observes source and attachment metadata without reading their contents", async () => {
    const directory = await mkdtemp(path.join(os.tmpdir(), "publish-observe-"))
    try {
      await mkdir(path.join(directory, "assets"))
      const sourcePath = path.join(directory, "notes.md")
      await writeFile(sourcePath, "# Notes")
      await writeFile(path.join(directory, "assets", "diagram.png"), "png")

      const first = await observePublishSource(sourcePath, [
        "assets/diagram.png",
      ])
      const second = await observePublishSource(sourcePath, [
        "assets/diagram.png",
      ])
      expect(second).toEqual(first)
      expect(first).toMatchObject({
        spec: "eidos.publish/local-observation@1",
        source: { bytes: "7" },
        attachments: [{ path: "assets/diagram.png", bytes: "3" }],
      })

      const captured = await observePublishSource(
        sourcePath,
        ["assets/diagram.png"],
        undefined,
        {
          token: "opaque-snapshot-token",
          contentFingerprint: `graft-sqlite-v1:${"a".repeat(64)}`,
        }
      )
      expect(captured.graftSnapshot).toEqual({
        token: "opaque-snapshot-token",
        contentFingerprint: `graft-sqlite-v1:${"a".repeat(64)}`,
      })

      await expect(
        observePublishSource(sourcePath, ["../secret.txt"])
      ).rejects.toThrow("invalid attachment path")
    } finally {
      await rm(directory, { recursive: true, force: true })
    }
  })
})
