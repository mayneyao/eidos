# Mobile plugin host

Android and iOS consume this internal source package through their Web editor
builds. Native Compose and SwiftUI screens manage installation, permissions,
activation and removal. The trusted WebView workbench handles plugin configuration
and launching. Each guest runs in an opaque-origin sandboxed iframe using the
canonical Plugin API bootstrap, CSP, manifest parser and request validator.
Eidos data operations use the canonical Runtime. Table action writes reuse
the desktop host's captured-target, revision and read-token checks.

## Using plugins

Android: **当前文件夹操作 → 插件**. iOS: **Space 操作 → 插件**.
Open **发现** to search the catalog, or **已安装 → 导入插件包** to select
a local `.eidos-plugin`. Select a result for details and **使用说明** for its
README. Review permissions and file defaults before enabling the plugin in
the current Space. Manage installed plugins offline from **已安装**. Use
**查看打开方式** to find supported file extensions. Refresh the market to
compare versions and install updates.
Discover and search read `plugins.mobile-v1.registry.json` from eidos-space/registry.
Publishers declare `mobile` on each release in `plugins.registry.json`. The registry
generator includes only releases marked true. Browsing needs one catalog request.
Installation verifies the archive digest, identity, version, and supported host
capabilities before permission review.

Dashboard 0.2.0 is hidden in Discover because its editor requires the desktop
resource embedding API. The local import path continues to check package and
host declarations independently of marketplace visibility.
On either app, **打开方式 → Markmap** renders the selected note.
On either mobile app, **打开方式 → Canvas** opens an existing `.canvas` file.
Use **保存** to write changes before closing the editor.
Workspace commands, including **Open Journals overview** and **Open today's
journal**, appear in the enabled plugin's details and do not require a file
selection. When configuring table plugins, select a file and a table first.
Chart and Map also integrate with the shared `.eidos` editor's saved views.
Configure Smart Actions outputs in its configuration page and save its API
connection before running an action. Writes require explicit confirmation.

| Published package   | Supported workflow                                         |
| ------------------- | ---------------------------------------------------------- |
| Markmap 0.4.0       | Render a selected Markdown document                        |
| Chart 0.3.2         | Read and aggregate table data; persist chart configuration |
| Map 0.3.0           | Configure location fields and render table records         |
| Journals 0.5.3      | Create/open today's note and browse its overview           |
| Smart Actions 0.4.0 | Configure outputs/connections; run guarded table writes    |
| GPX Viewer 0.2.0    | Open GPX files using the plugin's map view                 |
| Canvas 0.5.7        | Open, edit and save existing JSON Canvas files             |

The installer accepts format 2 packages and format 3 packages with declared
localization resources. Format 3 resources use the canonical package validation
rules, and plugin views and actions receive the app's language and message data.
Support is checked against declared capabilities, including for packages requiring
Plugin API 3.7.0. The installer accepts validated static file template
declarations for plugins shared with Lite. Creating from a template is
available in Lite. Background services, plugin storage, formatters,
unrestricted browser network access and workspace filemeta remain unsupported.

Plugin themes, including Forest and Maple Mono, are disabled on mobile.
Previously enabled themes are ignored; the app uses its built-in light/dark appearance.
The native shell keeps its platform font. External map resources and AI
providers require network access. Smart Actions requires the user's own
provider credentials; installing it does not configure a provider.

## Boundaries

Packages, enablement, settings and credentials are device-local, outside the
Space and Graft history. Confirming installation grants access only to the
originating Space, even if the selected Space changes during installation.
Changed packages require fresh enablement in other Spaces. Registry archives are SHA-256 checked;
local imports are identified separately. Android uses AndroidKeyStore and iOS
uses Keychain for connection secrets. Guest code receives proxy responses,
never credentials. Native bridges are restricted to the trusted workbench;
guest calls must pass declared-capability and binding checks in the host.

This implements the capabilities used by the listed registry packages, not
full Plugin API conformance. Plugin storage, formatters and workspace filemeta
are unsupported. Writable document file Views save the versioned working copy
for their bound UTF-8 file, up to 2 MiB. Direct writes to that file use the
document API. Workspace writes require workspace write permission and cannot replace
`.eidos` files; structured writes use the Runtime. Browser network access is
limited by each plugin's declared origins and CSP. API connection redirects
are rejected. Native settings/credentials are not synchronized between devices.

## Verification

Build both Web entries and typecheck them:

```sh
pnpm --filter @eidos.space/android-editor build:web
pnpm --filter @eidos.space/ios-editor build:web
pnpm --filter @eidos.space/android-editor typecheck
pnpm --filter @eidos.space/ios-editor typecheck
```

Save the full registry as `registry.json` alongside the published archives and
the generated `plugins.mobile-v1.registry.json` in the fixture directory.
To preview a catalog before publication, set `EIDOS_MOBILE_REGISTRY_PREVIEW` to
the absolute path of the generated mobile JSON during local builds. The apps
use this preview in place of the network catalog. Leave the variable unset for releases.

### Bundled offline catalog snapshot

`registry/plugins.mobile-v1.registry.json` in this package is the shared
snapshot both apps bundle as their editor-asset catalog, so Discover works
offline and before the network catalog is published. It is a verbatim copy
of the generated file from the `eidos-space/registry` checkout: 8 entries at
the time of writing (Canvas 0.5.7, Markdown Title Sync 0.2.0, GPX Viewer
0.2.0, Smart Actions 0.4.2, Map 0.3.0, Markmap 0.4.0, Chart 0.4.1,
Journals 0.5.3), all `mobile: true`, `preview: false`, with asset names
`<id>-<version>.eidos-plugin`, `tag` `v<version>`, 64-hex SHA-256 digests and
HTTPS GitHub Release URLs derived from the `eidos-space/*` repo. No entry
was excluded: nothing is insecure, local-path based, a theme, or malformed.
Install-time checks still verify the downloaded archive digest, identity,
version and declared capabilities before permission review.

To refresh:

1. In the registry checkout, declare `mobile: true` per release in
   `plugins.registry.json`, then run `node scripts/mobile-registry.mjs`
   (regenerates the catalog; refuses themes and duplicate ids) and
   `node scripts/mobile-registry.mjs --check`.
2. Validate the result against `schemas/plugins.schema.json` and the native
   rules: `schemaVersion` 1, unique ids, asset/tag/version consistency,
   lowercase 64-hex digests, no `http://`, localhost or local paths, and
   icon/screenshot paths that are SVG path data or relative image paths.
3. Copy the generated file to
   `packages/mobile-plugin-host/registry/plugins.mobile-v1.registry.json`
   and confirm it is byte-identical (e.g. matching SHA-256) unless an entry
   was deliberately excluded, in which case record why here.

Publishing gap: the generated mobile catalog is not yet published upstream
(it is unmerged in the registry checkout, so the
`raw.githubusercontent.com/eidos-space/registry/main/...` URL the apps fetch
does not serve it yet). The bundled snapshot bridges that gap; refresh it
as above until the upstream file ships, then the network catalog and the
snapshot should agree. Two known upstream defects ride along in the
verbatim copy: four entries' free-text `compatibility` still says "Android
and iOS are unsupported" (stale desktop prose; `mobile: true` is the
authoritative opt-in and the mobile apps do not parse that text), and the
public release assets/screenshots were only checked structurally here, not
downloaded — their digests are enforced at install time.

For iOS simulator UI tests, build a Debug app with the preview catalog and
use an isolated simulator with no installed plugins. Pass the following
environment variables to `xcodebuild test` for the corresponding scenarios.

- `TEST_RUNNER_EIDOS_MARKET_PREVIEW=1` enables search and recovery tests.
  Copy the generated mobile catalog to `/tmp/eidos-mobile-plugin-fixtures/`
  for the recovery test, or set `TEST_RUNNER_EIDOS_PLUGIN_FIXTURES`.
- `TEST_RUNNER_EIDOS_MARKET_LIFECYCLE=1` installs Canvas from its GitHub
  release, checks opening instructions, toggles enablement, and uninstalls it.
- `TEST_RUNNER_EIDOS_MARKET_IMPORT=1` exercises the system picker. Place an
  invalid `Invalid-Sample.eidos-plugin` and the Canvas 0.5.7 release archive
  in the app's Documents directory. Add Canvas 0.5.6 and set
  `TEST_RUNNER_EIDOS_MARKET_UPDATE=1` to verify an in-place upgrade as well.

The smoke script separately checks archive hashes and runs the published modules
in Chromium with a real SQLite Runtime:

```sh
node scripts/run-electron-node.mjs packages/mobile-plugin-host/scripts/smoke.mjs /path/to/fixtures
```

The Smart Actions test substitutes a deterministic AI response, then verifies
the published extension's real guarded writes. It does not contact a paid API.
Android's `MobilePluginServiceTest` covers native filesystem boundaries and,
with the `pluginFixtures` instrumentation argument, validates/installs the same
archives. That fixture directory must be readable by the app process.
iOS's `testPluginWorkbenchOpensOffline` checks the actual WKWebView entry.

## Mobile navigation pages

Android shows enabled Page views in its bottom navigation when the manifest
explicitly declares a navigation placement:

```json
{ "location": "navigation", "view": "overview" }
```

The target must be a `kind: "page"` view. Its title labels the destination.
Command-palette actions alone do not create navigation entries. Navigation
opens the page directly without the plugin workbench or a file picker.
Enablement is scoped to the current Space; disabling or uninstalling removes
the destination. Additional pages beyond the bottom bar capacity appear in
the More menu. Switching to a built-in tab retains the last plugin page;
switching Space, changing its package, or revoking its permissions disposes it.
