import fs from "node:fs/promises"
import { createRequire } from "node:module"
import path from "node:path"
import { fileURLToPath } from "node:url"

import { describe, expect, it } from "vitest"
import { parse } from "yaml"

const appRoot = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../.."
)

async function readJson(
  relativePath: string
): Promise<Record<string, unknown>> {
  return JSON.parse(
    await fs.readFile(path.join(appRoot, relativePath), "utf8")
  ) as Record<string, unknown>
}

describe("Eidos Lite package identity", () => {
  it.each([
    "electron-builder.json",
    "electron-builder.dev.json",
    "electron-builder.dev.mjs",
    "electron-builder.linux.json",
  ])("validates %s with the installed packager schema", async (configPath) => {
    const packageRequire = createRequire(path.join(appRoot, "package.json"))
    const builderRequire = createRequire(
      packageRequire.resolve("electron-builder")
    )
    const { getConfig, validateConfiguration } = builderRequire(
      "app-builder-lib/out/util/config/config.js"
    ) as {
      getConfig(
        projectDir: string,
        configPath: string,
        overrides: undefined
      ): Promise<Record<string, unknown>>
      validateConfiguration(
        config: Record<string, unknown>,
        logger: unknown
      ): Promise<void>
    }
    const { DebugLogger } = builderRequire("builder-util") as {
      DebugLogger: new () => unknown
    }
    const config = await getConfig(appRoot, configPath, undefined)
    await expect(
      validateConfiguration(config, new DebugLogger())
    ).resolves.toBeUndefined()
  })

  it("allows the renderer to fetch tokenized local media previews", async () => {
    const html = await fs.readFile(path.resolve(appRoot, "index.html"), "utf8")

    expect(html).toContain("connect-src 'self' eidos-space-media:;")
  })

  it("registers media with a standard origin for MP4 tail metadata and seeking", async () => {
    const application = await fs.readFile(
      path.resolve(appRoot, "src/main/application.ts"),
      "utf8"
    )
    const mediaPrivileges = application.match(
      /scheme: EIDOS_SPACE_MEDIA_SCHEME,\s*privileges: \{([^}]+)\}/
    )?.[1]
    // Without this, Chromium disables playback when it must read a nonzero
    // range before loadedmetadata (small videos can still appear to work).
    expect(mediaPrivileges).toMatch(/standard:\s*true/)
    expect(mediaPrivileges).toMatch(/stream:\s*true/)
  })

  it("keeps heavy packaged verification outside the first-window startup path", async () => {
    const [
      bootstrapSource,
      applicationSource,
      pluginIpcSource,
      startupSmokeSource,
    ] = await Promise.all([
      fs.readFile(path.resolve(appRoot, "src/main/main.ts"), "utf8"),
      fs.readFile(path.resolve(appRoot, "src/main/application.ts"), "utf8"),
      fs.readFile(
        path.resolve(appRoot, "src/main/plugins/plugin-ipc.ts"),
        "utf8"
      ),
      fs.readFile(
        path.resolve(appRoot, "src/main/packaged-startup-smoke.ts"),
        "utf8"
      ),
    ])

    expect(bootstrapSource).toMatch(/^import \{ app \} from "electron"/m)
    expect(bootstrapSource).not.toContain("WindowController")
    expect(bootstrapSource).toContain('import("./application")')
    expect(applicationSource).not.toMatch(/^import .*packaged-.*smoke/m)
    expect(applicationSource).toContain('"./packaged-startup-smoke"')
    expect(applicationSource).toContain('await import("./packaged-smoke")')
    expect(applicationSource).toContain("process.exit(isPackagedSmoke ? 2 : 0)")
    expect(applicationSource.indexOf("runPackagedStartupSmoke")).toBeLessThan(
      applicationSource.indexOf("verifyPluginPackageForSmoke")
    )
    expect(pluginIpcSource).not.toMatch(
      /^import .*@eidos\.space\/plugin-runtime\/compiler/m
    )
    expect(pluginIpcSource).toContain(
      'await import("@eidos.space/plugin-runtime/compiler")'
    )
    expect(startupSmokeSource).not.toContain(
      "@eidos.space/eidos-file/better-sqlite3"
    )
  })

  it("keeps an independent application identity and release metadata", async () => {
    const packageJson = await readJson("package.json")
    const builder = await readJson("electron-builder.json")
    const linuxBuilder = await readJson("electron-builder.linux.json")
    const scripts = packageJson.scripts as Record<string, string>

    expect(packageJson.name).toBe("@eidos.space/eidos-lite-desktop")
    expect(packageJson.author).toBe("mayneyao")
    expect(packageJson.homepage).toBe("https://eidos.space")
    expect(builder.appId).toBe("space.eidos.lite")
    expect(builder.productName).toBe("Eidos Lite")
    expect(linuxBuilder).toMatchObject({
      extends: "./electron-builder.json",
      productName: "eidos-lite",
      artifactName: "Eidos Lite-${version}-${os}-${arch}.${ext}",
      extraMetadata: { productName: "Eidos Lite" },
      linux: {
        desktop: {
          entry: {
            Name: "Eidos Lite",
            StartupWMClass: "Eidos Lite",
          },
        },
      },
    })
    expect(builder.protocols).toEqual([
      {
        name: "Eidos Lite plugin installation",
        schemes: ["eidos-lite"],
      },
    ])
    expect(builder.fileAssociations).toEqual([
      {
        ext: "eidos",
        name: "Eidos File",
        description: "Eidos local database file",
        role: "Editor",
      },
      {
        ext: "eidos-plugin",
        name: "Eidos Plugin",
        description: "Eidos plugin installation package",
        role: "Viewer",
        mimeType: "application/x-eidos-plugin",
      },
    ])
    for (const scriptName of [
      "build",
      "build:production",
      "package:dir",
      "package:production:dir",
    ]) {
      expect(scripts[scriptName]).toContain("verify-electron-output.mjs")
    }
  })

  it("packages native runtimes and the dedicated Eidos Publish engine", async () => {
    const packageJson = await readJson("package.json")
    const builder = await readJson("electron-builder.json")
    const scripts = packageJson.scripts as Record<string, string>
    const dependencies = packageJson.dependencies as Record<string, string>
    const optionalDependencies = packageJson.optionalDependencies as Record<
      string,
      string
    >

    expect(packageJson.dependencies).toMatchObject({
      "@eidos.space/graft": expect.any(String),
      "@xterm/addon-fit": expect.any(String),
      "@xterm/addon-web-links": expect.any(String),
      "@xterm/xterm": expect.any(String),
      "node-pty": expect.any(String),
    })
    expect(packageJson.dependencies).not.toHaveProperty("@wterm/dom")
    expect(packageJson.dependencies).not.toHaveProperty("better-sqlite3")
    expect(packageJson.dependencies).not.toHaveProperty("bindings")
    expect(packageJson.dependencies).not.toHaveProperty("file-uri-to-path")
    // Keep target binaries reachable as direct optional dependencies: pnpm's
    // transitive graph alone can omit them when packaging on another CPU.
    for (const platform of [
      "darwin-arm64",
      "darwin-x64",
      "linux-arm64",
      "linux-x64",
      "win32-x64",
    ]) {
      expect(optionalDependencies[`@esbuild/${platform}`]).toBe(
        dependencies.esbuild
      )
    }
    for (const platformPackage of [
      "@eidos.space/graft-darwin-arm64",
      "@eidos.space/graft-darwin-x64",
      "@eidos.space/graft-linux-arm64-gnu",
      "@eidos.space/graft-linux-x64-gnu",
      "@eidos.space/graft-win32-x64-msvc",
    ]) {
      expect(optionalDependencies[platformPackage]).toBe(
        dependencies["@eidos.space/graft"]
      )
    }
    expect(scripts["native:node"]).toBeUndefined()
    expect(scripts["native:electron"]).toBeUndefined()
    expect(JSON.stringify(builder)).not.toContain("better-sqlite3")
    expect(builder.asarUnpack).toContain("**/node_modules/node-pty/**/*")
    expect(builder.extraResources).toEqual([
      {
        from: "resources/file-runtime",
        to: "file-runtime",
        filter: ["eidos-file-runtime.node"],
      },
      {
        from: "resources/asr",
        to: "asr",
        filter: ["eidos-asr.node"],
      },
      {
        from: "resources/plugin-sandbox",
        to: "plugin-sandbox",
        filter: ["plugin-sandbox", "plugin-sandbox.exe"],
      },
      {
        from: "node_modules/typescript/lib",
        to: "app.asar.unpacked/node_modules/typescript/lib",
        filter: ["lib*.d.ts"],
      },
      {
        from: "resources/publish-engine",
        to: "publish-engine",
        filter: ["**/*"],
      },
      {
        from: "resources/vtab",
        to: "vtab",
        filter: ["**/*"],
      },
      {
        from: "assets/tinytranslate",
        to: "tinytranslate",
        filter: ["tinytranslate.wasm", "LICENSE", "NOTICE"],
      },
    ])
    expect(scripts["prepare:publish-engine"]).toBe(
      "node scripts/prepare-publish-engine.mjs"
    )
    expect(scripts["prepare:vtab"]).toBe("node scripts/prepare-vtab.mjs")
    expect(scripts["prepare:terminal"]).toBe(
      "node scripts/prepare-terminal.mjs"
    )
    expect(scripts["prepare:asr"]).toBe("node scripts/prepare-asr.mjs")
    expect(scripts.test).toContain("prepare:terminal")
    expect(scripts.test).toContain("prepare:asr")
    for (const scriptName of [
      "dev",
      "build",
      "build:production",
      "build:release",
    ]) {
      expect(scripts[scriptName]).toContain("prepare:terminal")
      expect(scripts[scriptName]).toContain("prepare:file-runtime")
      expect(scripts[scriptName]).toContain("prepare:asr")
      expect(scripts[scriptName]).toContain("prepare:plugin-compiler")
    }
    expect(scripts["prepare:plugin-compiler"]).toBe(
      "pnpm --filter @eidos.space/plugin-runtime build && pnpm --filter @eidos.space/eidos-file build && node scripts/prepare-plugin-sandbox.mjs"
    )
    for (const scriptName of [
      "package:dir",
      "package:production:dir",
      "package:release",
      "package:release:linux",
    ]) {
      expect(scripts[scriptName]).toContain("prepare:publish-engine")
      expect(scripts[scriptName]).toContain("prepare:vtab")
    }
    expect(scripts["test:graft:cli"]).toBeUndefined()
    expect(scripts["graft:install"]).toBeUndefined()
    expect(scripts["package:dir"]).not.toContain("graft:install")
    expect(scripts["package:production:dir"]).not.toContain("graft:install")
    await expect(
      fs.access(path.join(appRoot, "graft-runtime-manifest.json"))
    ).rejects.toThrow()
    await expect(
      fs.access(path.join(appRoot, "scripts/install-graft-runtime.mjs"))
    ).rejects.toThrow()
    await expect(
      fs.access(path.join(appRoot, "scripts/prepare-publish-engine.mjs"))
    ).resolves.toBeUndefined()
    await expect(
      fs.access(path.join(appRoot, "scripts/prepare-vtab.mjs"))
    ).resolves.toBeUndefined()
  })

  it("uses the checked-in cyan Eidos Lite icons on every target", async () => {
    const builder = await readJson("electron-builder.json")
    const mac = builder.mac as Record<string, unknown>
    const win = builder.win as Record<string, unknown>
    const linux = builder.linux as Record<string, unknown>
    const icons = [
      [mac.icon, Buffer.from("icns")],
      [win.icon, Buffer.from([0, 0, 1, 0])],
    ] as const

    expect(mac.icon).toBe("assets/logo.icns")
    expect(win.icon).toBe("assets/logo.ico")
    expect(linux.icon).toBe("assets/icons")

    for (const [configuredPath, signature] of icons) {
      expect(typeof configuredPath).toBe("string")
      const bytes = await fs.readFile(
        path.resolve(appRoot, configuredPath as string)
      )
      expect(bytes.subarray(0, signature.length)).toEqual(signature)
    }

    const linuxIcon = await fs.readFile(
      path.resolve(appRoot, linux.icon as string, "512x512.png")
    )
    expect(linuxIcon.subarray(0, 4)).toEqual(
      Buffer.from([0x89, 0x50, 0x4e, 0x47])
    )
    expect(linuxIcon.readUInt32BE(16)).toBe(512)
    expect(linuxIcon.readUInt32BE(20)).toBe(512)

    const source = await fs.readFile(
      path.resolve(appRoot, "assets/logo.svg"),
      "utf8"
    )
    expect(source).toContain('fill="#007284"')
    expect(source).not.toContain('fill="#828282"')
  })

  it("keeps macOS and Linux packaged smoke architectures in the Lite-only gate", async () => {
    const workflow = await fs.readFile(
      path.resolve(
        appRoot,
        "../../.github/workflows/eidos-lite-desktop-gates.yml"
      ),
      "utf8"
    )

    expect(workflow).toContain("runner: macos-15\n")
    expect(workflow).toContain("runner: macos-15-intel\n")
    expect(workflow).toContain("run: pnpm build:eidos-lite:dev")
    expect(workflow).toContain('- "crates/eidos-asr-napi/**"')
    expect(workflow).toContain("cargo test -p eidos-asr-napi --locked")
    expect(workflow).toContain(
      'pnpm --filter "@eidos.space/eidos-lite-desktop" prepare:asr'
    )
    expect(workflow).toContain("name: Observe fresh packaged smoke")
    expect(workflow).toContain("EIDOS_LITE_SMOKE_PERFORMANCE_POLICY: observe")
    const jobs = (
      parse(workflow) as {
        jobs: Record<
          string,
          { needs?: string; uses?: string; with?: Record<string, unknown> }
        >
      }
    ).jobs
    expect(jobs["macos-performance"]).toBeUndefined()
    expect(jobs["packaged-linux"]).toMatchObject({
      strategy: {
        matrix: {
          include: [
            { architecture: "x64", runner: "ubuntu-latest" },
            { architecture: "arm64", runner: "ubuntu-24.04-arm" },
          ],
        },
      },
      steps: expect.arrayContaining([
        expect.objectContaining({
          run: "pnpm build:eidos-lite:release:linux",
        }),
        expect.objectContaining({
          env: {
            EIDOS_LITE_SMOKE_EXPECTED_ENVIRONMENT: "production",
            EIDOS_LITE_SMOKE_PERFORMANCE_POLICY: "observe",
          },
          run: expect.stringContaining(
            'EIDOS_LITE_PACKAGED_APP="$executable" dbus-run-session -- xvfb-run --auto-servernum pnpm smoke:eidos-lite-packaged'
          ),
        }),
      ]),
    })
    expect(workflow).not.toContain("name: Enforce packaged performance")
    expect(workflow).toContain(
      "if: ${{ steps.staging-archive.outcome == 'success' }}"
    )
    expect(workflow).not.toContain("test:performance")
    expect(workflow).not.toContain("softprops/action-gh-release")
  })

  it("ships Lite through an isolated release and update channel", async () => {
    const packageJson = await readJson("package.json")
    const rootPackageJson = await readJson("../../package.json")
    const builder = await readJson("electron-builder.json")
    const mac = builder.mac as Record<string, unknown>
    const win = builder.win as Record<string, unknown>
    const linux = builder.linux as Record<string, unknown>
    const deb = builder.deb as Record<string, unknown>
    const publish = builder.publish as Record<string, unknown>
    const workflow = await fs.readFile(
      path.resolve(
        appRoot,
        "../../.github/workflows/build-and-release-eidos-lite.yml"
      ),
      "utf8"
    )
    const packagedSmoke = await fs.readFile(
      path.resolve(appRoot, "scripts/packaged-smoke.mjs"),
      "utf8"
    )
    const scripts = packageJson.scripts as Record<string, string>
    const rootScripts = rootPackageJson.scripts as Record<string, string>

    expect(packageJson.dependencies).toMatchObject({
      "electron-updater": expect.any(String),
    })
    expect(scripts["build:release"]).toContain("--mode eidos-release")
    expect(scripts["package:release"]).toContain("--publish never")
    expect(scripts["package:release:linux"]).toContain(
      "--config electron-builder.linux.json"
    )
    expect(rootScripts["build:eidos-lite:release:linux"]).toContain(
      "package:release:linux"
    )
    expect(publish).toEqual({
      provider: "generic",
      url: "https://download.eidos.space/lite/updates/stable",
      channel: "latest",
    })
    expect(mac.forceCodeSigning).toBe(true)
    expect(mac.hardenedRuntime).toBe(true)
    expect(mac.notarize).toBe(true)
    expect(mac.entitlements).toBe("build/entitlements.mac.plist")
    expect(mac.entitlementsInherit).toBe("build/entitlements.mac.inherit.plist")
    expect(mac.extendInfo).toMatchObject({
      NSMicrophoneUsageDescription: expect.stringContaining("microphone"),
    })
    for (const entitlementsPath of [
      "build/entitlements.mac.plist",
      "build/entitlements.mac.inherit.plist",
    ]) {
      const plist = await fs.readFile(
        path.resolve(appRoot, entitlementsPath),
        "utf8"
      )
      expect(plist).toContain(
        "<key>com.apple.security.device.audio-input</key>\n    <true/>"
      )
      expect(plist).toContain(
        "<key>com.apple.security.cs.allow-jit</key>\n    <true/>"
      )
      expect(plist).toContain(
        "<key>com.apple.security.cs.allow-unsigned-executable-memory</key>\n    <true/>"
      )
      expect(plist).toContain(
        "<key>com.apple.security.cs.disable-library-validation</key>\n    <true/>"
      )
      expect(plist).not.toContain("com.apple.security.app-sandbox")
    }
    const macReleaseScript = await fs.readFile(
      path.resolve(appRoot, "scripts/package-macos-release.mjs"),
      "utf8"
    )
    expect(macReleaseScript).toContain("verifySignedMacEntitlements")
    expect(macReleaseScript).toContain("com.apple.security.device.audio-input")
    expect(win.forceCodeSigning).toBe(false)
    expect(linux.target).toEqual(["AppImage", "deb"])
    expect(linux.executableName).toBe("eidos-lite-desktop")
    expect(linux.category).toBe("Utility")
    expect(linux.synopsis).toBe(
      "Local-first desktop editor for Eidos File Spaces"
    )
    expect(linux.maintainer).toBe("Mayne <i@gine.me>")
    expect(deb).toEqual({
      packageName: "eidos-lite",
      packageCategory: "utils",
      priority: "optional",
    })
    expect(workflow).toContain('- "lite-v*"')
    expect(workflow).toContain("pnpm build:eidos-lite:release")
    expect(workflow).toContain("Build signed and notarized macOS release")
    expect(workflow).not.toContain("--config.mac.notarize.")
    const macReleaseStep = workflow.match(
      /- name: Build signed and notarized macOS release[\s\S]*?(?=\n\s+- name:)/
    )?.[0]
    expect(macReleaseStep).toContain(
      "APPLE_TEAM_ID: ${{ secrets.APPLE_TEAM_ID }}"
    )
    expect(macReleaseStep).toContain("prepare:publish-engine")
    expect(macReleaseStep).toContain("prepare:vtab")
    expect(macReleaseStep).toContain("package-macos-release.mjs")
    expect(macReleaseStep?.indexOf("prepare:publish-engine")).toBeLessThan(
      macReleaseStep?.indexOf("package-macos-release.mjs") ?? -1
    )
    expect(macReleaseStep?.indexOf("prepare:vtab")).toBeLessThan(
      macReleaseStep?.indexOf("package-macos-release.mjs") ?? -1
    )
    expect(workflow).toContain("Build unsigned Windows release")
    expect(workflow).toContain("Build unsigned Linux release")
    expect(workflow).toContain("pnpm build:eidos-lite:release:linux")
    expect(workflow).toContain("Install native FPM on Linux")
    expect(workflow).toContain("sudo gem install --no-document fpm -v 1.15.1")
    expect(workflow).toContain("USE_SYSTEM_FPM: true")
    expect(workflow).toContain("Install and validate Debian package")
    expect(workflow).toContain('package="$(realpath "$package")"')
    expect(workflow).toContain('sudo apt-get install -y "$package"')
    expect(workflow).toContain("dpkg-query --listfiles eidos-lite")
    expect(workflow).toContain(
      'test "$(realpath "$installed_executable")" = /opt/eidos-lite/eidos-lite-desktop'
    )
    // electron-builder 26 only applies the SUID bit when the kernel lacks
    // unprivileged user namespaces. The Debian validation mirrors that probe and
    // must not hard-code the old 4755 contract.
    expect(workflow).not.toContain("= root:root:4755")
    expect(workflow).toContain("expected_sandbox_mode=755")
    expect(workflow).toContain("expected_sandbox_mode=4755")
    expect(workflow).toContain(
      "[[ -L /proc/self/ns/user ]] && unshare --user true"
    )
    expect(workflow).toContain("dist-app/*.deb")
    expect(workflow).toContain("-name '*.deb'")
    expect(workflow).not.toContain(
      "matrix.platform == 'mac' && secrets.MACOS_CERTIFICATE"
    )
    expect(workflow).not.toContain('executable="$(realpath "$executable")"')
    expect(workflow).toContain('EIDOS_LITE_PACKAGED_APP="$executable"')
    expect(packagedSmoke).toContain(
      "const resolvedExecutable = await fs.realpath(executable)"
    )
    expect(packagedSmoke).toContain('"publish-engine"')
    expect(packagedSmoke).toContain('["publish", "collect"]')
    expect(workflow).toContain("EIDOS_LITE_SMOKE_PERFORMANCE_POLICY: observe")
    const releaseJobs = (
      parse(workflow) as {
        jobs: Record<string, { needs?: string | string[]; uses?: string }>
      }
    ).jobs
    expect(releaseJobs["macos-performance"]).toBeUndefined()
    expect(releaseJobs.release.needs).toEqual([
      "verify-source",
      "build",
      "build-mac-x64",
      "deploy-update-router",
    ])
    expect(releaseJobs["verify-source"].needs).toBe("verify")
    expect(releaseJobs["deploy-update-router"].needs).toBe("verify-source")
    expect(releaseJobs["build-mac-x64"]).toMatchObject({
      needs: "verify",
      uses: "./.github/workflows/build-lite-macos-x64.yml",
    })
    expect(workflow.match(/lite-performance-report.mjs guard/g)).toHaveLength(2)
    expect(workflow).not.toContain("Enforce packaged release performance")
    expect(workflow).not.toContain("Enforce packaged Linux release performance")
    expect(workflow).toContain("dbus-run-session -- xvfb-run")
    expect(workflow).toContain(
      "EIDOS_LITE_SMOKE_EXPECTED_ENVIRONMENT: production"
    )
    expect(workflow).not.toContain(
      "Build unsigned staging package for process-boundary smoke"
    )
    expect(workflow).toContain("codesign --verify --deep --strict")
    expect(workflow).toContain("Get-AuthenticodeSignature")
    expect(workflow).toContain('$signature.Status -ne "NotSigned"')
    expect(workflow).not.toContain("WINDOWS_CERTIFICATE")
    expect(workflow).toContain('wranglerVersion: "4.102.0"')
    expect(workflow).toContain(
      'test -f "release-upload/Eidos Lite-${version}-linux-x86_64.AppImage"'
    )
    expect(workflow).toContain(
      'test -f "release-upload/Eidos Lite-${version}-linux-amd64.deb"'
    )
    expect(workflow).toContain(
      'test -f "release-upload/Eidos Lite-${version}-linux-arm64.deb"'
    )
    expect(workflow).toContain(
      'grep -Fq "Eidos Lite-${version}-linux-amd64.deb"'
    )
    expect(workflow).toContain(
      "copy_metadata lite-linux-arm64 latest-linux-arm64.yml linux arm64"
    )
    expect(workflow).toContain("latest-mac.yml mac arm64")
    expect(workflow).toContain("softprops/action-gh-release@v2")
    expect(workflow).toContain("generate_release_notes: false")
    expect(workflow).not.toContain("generate_release_notes: true")
    expect(workflow).toContain(
      "body_path: apps/eidos-lite-desktop/RELEASE_NOTES.md"
    )
    expect(workflow).toContain("audit-release-notes.mjs")
    expect(workflow).toContain("--unpublished-tag lite-v0.1.14")
    expect(workflow).toContain("--unpublished-tag lite-v0.1.15")
    expect(workflow).toContain("--unpublished-tag lite-v0.1.16")
    expect(workflow).toContain("--unpublished-tag lite-v0.1.17")
    expect(workflow).toContain("Verify published release notes")
    expect(workflow).toContain("Verify live update metadata")
    expect(workflow).toContain("--range 0-0 --output /dev/null")
  })

  it("keeps local-first performance budgets and the real-Space gate executable", async () => {
    const packageJson = await readJson("package.json")
    const scripts = packageJson.scripts as Record<string, string>
    const [contract, performanceSmoke, architecture, operations, conversions] =
      await Promise.all([
        fs.readFile(
          path.resolve(appRoot, "src/shared/performance-contract.ts"),
          "utf8"
        ),
        fs.readFile(
          path.resolve(appRoot, "scripts/performance-smoke.mjs"),
          "utf8"
        ),
        fs.readFile(path.resolve(appRoot, "docs/ARCHITECTURE.md"), "utf8"),
        fs.readFile(path.resolve(appRoot, "docs/OPERATIONS.md"), "utf8"),
        fs.readFile(
          path.resolve(
            appRoot,
            "../../packages/eidos-file/FIELD-CONVERSION.md"
          ),
          "utf8"
        ),
      ])

    expect(scripts["test:performance"]).toContain("performance-smoke.mjs")
    expect(scripts["test:performance:large"]).toContain(
      "large-space-performance.mjs"
    )
    expect(contract).toContain("packagedColdStart: 2_000")
    expect(contract).toContain("nativeOpenTenMiB: 1_500")
    expect(contract).toContain("gridFirstPageHundredThousandRows: 2_000")
    expect(contract).toContain("tableOpenMillionRows: 2_000")
    expect(contract).toContain("tableRowMutationP95: 200")
    expect(contract).toContain("tablePhysicalSchemaMutationMillionRows: 5_000")
    expect(contract).toContain("fieldConversionRewriteMillionRows: 60_000")
    expect(contract).toContain("csvImportMillionRows: 60_000")
    expect(contract).toContain("checkpointAcknowledgement: 2_000")
    expect(contract).toContain('saveVersion: ["graft-stage", "graft-commit"]')
    expect(performanceSmoke).toContain("table-performance.test.ts")
    expect(performanceSmoke).toContain("field-conversion-performance.test.ts")
    expect(performanceSmoke).toContain("csv-performance.test.ts")
    expect(architecture).toContain("### Local-first performance contract")
    expect(architecture).toContain("one-million-row")
    expect(operations).toContain("million-row matrix")
    expect(operations).toContain("pnpm test:eidos-lite:performance:large")
    expect(conversions).toContain("## Editor conversion matrix")
    expect(conversions).toContain("## Performance contract")
  })

  it("documents install, upgrade, rollback, diagnostics, and external release gates", async () => {
    const runbook = await fs.readFile(
      path.resolve(appRoot, "docs/RELEASE-RUNBOOK.md"),
      "utf8"
    )

    expect(runbook).toContain("## Install and upgrade")
    expect(runbook).toContain("## Rollback")
    expect(runbook).toContain("## Diagnostics and support handoff")
    expect(runbook).toContain("## Uninstall")
    expect(runbook).toContain("## Public-release blockers")
    expect(runbook).toContain("&format=deb")
    expect(runbook).toContain("Debian packages")
    expect(runbook).toContain("must leave all ordinary Space folders untouched")
  })
})
