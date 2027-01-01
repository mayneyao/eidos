# Eidos Lite Desktop

Local device connections are managed in **Settings → Devices**, including the
LAN service, pairing codes, approval, and revoking a device. Pairing works without
an open Space and does not require a cloud account. Each Space's **Sync → Device
Sync** panel controls whether that Space is available and displays transfer or
conflict status. Shared Spaces remain available when switching Spaces or closing
their editor window while Eidos Lite is running. Stop sharing in the Space panel,
or stop the LAN service to stop all sharing. Paired-device authorization is retained
when the service stops. Eidos Lite remembers enabled services and shared Spaces
and restores them in the background after restarting, without opening pairing
codes or editor windows. Explicitly stopping the LAN service disables restart
restoration and stops sharing all Spaces. Unavailable or replaced folders are
not shared; an unavailable folder is retried on the next app launch.

Pairing codes use IPv4 addresses assigned to the computer's network adapters,
including custom Wi-Fi subnets such as `50.0.1.x`. They prefer physical adapters
and include alternatives when several addresses are available. The phone verifies the
computer's certificate before choosing an endpoint and requesting approval. Generate
a new code after changing networks; allow Eidos Lite through the computer's firewall.

After a phone submits the pairing code, it shows **等待电脑授权** and the computer
name. Eidos Lite presents a native dialog identifying the phone, with Accept and
Reject actions. Each request sends one system notification with the default system
sound; notification permissions, sound preferences and Do Not Disturb control its
delivery. Background and minimized windows are not forced to the foreground.
Click the notification to return to the dialog, or open **Settings → Devices**.
Cancel on the phone to dismiss a pending request. Requests expire with the pairing
code after five minutes; rejection or expiry requires a new code.

Use the Space name at the top of the Explorer to switch recent Spaces, open
or create a folder, or open a synced Space. Switching Spaces checks unsaved
text drafts before releasing the previous local session.

Lite reopens the most recently opened Space on startup. The Space selector appears
on first use, when there is no remembered Space, or when the last folder is
unavailable or cannot be opened. Closing a Space window keeps the selector closed;
on macOS, clicking the Dock icon with no windows open reopens the last Space.
Opening a file or installing a plugin from outside Lite takes priority over
reopening the last Space.

File editor plugins: [specification](../../docs/specs/eidos-lite-plugins-1.0.md),
[SDK](../../packages/plugin-sdk/README.md), and
[developer quick start](../../packages/plugin-tools/README.md).
The current Plugin 1.0 implementation supports offline document/page views and
lazy workspace/document actions with one device-wide installation catalog,
independent Space enablement and default editors, source watching,
scoped text handles and local package installation. The host now has a tested
text/directory grant policy and local grant persistence: permissions and include
filters intersect the current declaration with the approved ceiling, grants are
separate per Space/plugin, and revoke/rebind invalidates live handles. This is
host infrastructure only. A native CLI transport and Lite adapter now provide
directory listing and bounded text read/create/save, with directory-handle path
traversal, symlink/hard-link rejection, root identity checks, revision checks and
UTF-8/UTF-16 preservation. The caller must still apply grant filters, register
protected source/config roots, and connect shared working copies and recovery.
Resource picking and guest resource RPC are not connected, so installation still
rejects named resources. Table views/actions and authoring IPC also remain pending;
this is not complete Plugin 1.0 conformance.
Plugins install once per device under `~/.eidos/plugins`
(`%USERPROFILE%\.eidos\plugins` on Windows; override the location with an
absolute `EIDOS_HOME`). Development and packaged-smoke profiles redirect Electron
`userData`, so
`EIDOS_LITE_DEV_USER_DATA=/absolute/test/profile pnpm dev:eidos-lite`
from the repository root keeps an isolated plugin store and never touches the
shared Eidos home. The first launch after upgrading migrates an existing
`userData/plugins` store into the home.

### Agent home and Pi extensions

Lite stores each Space's Pi conversations as JSONL files under
`~/.eidos/sessions/<space-id>/`. They stay outside Space sync. The same
`EIDOS_HOME` override and isolated profile rules apply to sessions and plugins.
Global skills live in `agent/skills/<name>/SKILL.md` under this home.
The default profile also reads `~/.agents/skills` as a read-only library.
Eidos skills take precedence on name collisions. Space skills remain in
`<space>/.agents/skills`.

Open **Settings → Models** or select **Set up models** in an empty chat.
Choose **Add provider** if you already have a connection. Search by provider
name or ID. For ChatGPT and OpenRouter, complete sign-in in your browser.
For GitHub Copilot (github.com), Kimi Code, Meta Muse, xAI and Radius, select
**Open browser** and enter the displayed device code if prompted.

You can also save a provider API key or enter an OpenAI-compatible
base URL, model ID and key. Use HTTPS or a local loopback HTTP endpoint.
Select a model in chat. **Test connection** sends a short request after
confirmation and may incur usage charges. No separate Pi installation is needed.

Eidos Lite stores credentials as plain JSON in `~/.eidos/agent/auth.json` by default.
All Spaces in the same profile share them. The default profile falls back to
Pi credentials per provider and uses Pi's `models.json` when its own is absent.
Expand an inherited provider and choose **Ignore in Eidos Lite** to hide its models
across Spaces in this profile. Use **Ignored providers → Restore** to bring it
back. This leaves Pi credentials and environment variables untouched. A key
saved in Eidos Lite overrides this preference. Removing it restores the previous
visibility of the inherited provider.

For an isolated Vite development profile, set
`EIDOS_LITE_DEV_USE_PI_PROVIDERS=1` before running `pnpm dev:eidos-lite`
to use credentials missing from Lite and prefer `models.json` from
`PI_CODING_AGENT_DIR` (default `~/.pi/agent`).
Sessions, model cache, skills, extensions and plugins stay isolated.
Packaged apps ignore this switch.

To try a local Pi extension, save this file as `~/.eidos/agent/extensions/hello.ts`.

```ts
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent"

export default function (pi: ExtensionAPI) {
  pi.registerCommand("hello", {
    description: "Greet the current user",
    async handler(args) {
      pi.sendMessage({
        customType: "hello",
        content: "Hello " + args,
        display: true,
      })
    },
  })
}
```

Open **Plugins → Pi extensions** or **Manage extensions** in
Agent settings. **Open folder** opens the extension directory for the current
profile. Lite discovers individual files and folders with an `index.ts` or
`index.js` entry. Click a filename to preview its source, then use the switch
and confirm **Trust and enable**. A missing entry can still be disabled.

You can also list trusted entry points in `~/.eidos/agent/settings.json`.

```json
{ "trustedExtensions": ["hello.ts"] }
```

Select **Full access** in a chat and send `/pi:hello Eidos`. The short form
`/hello Eidos` also works when no skill claims that name. Remove an entry
from the list to disable it.

Send `/reload` to reload trusted Pi extensions in the current Full access chat
without sending a model request. The **Reload extensions** button on the
management page refreshes the list and reloads active Full access chats.
Turn on **Developer mode** there to watch local source files under
`agent/extensions`. Changes are grouped and applied after running tasks finish.
Developer mode is off by default. A new entry still requires explicit trust.
Extension commands can request a reload with `await ctx.reload()` and should
return immediately. Use `session_shutdown` to clean up listeners and timers.
If a source edit fails to load, fix the error and reload again.

Only allow code and dependencies you trust. Extensions run as native Node.js
code with your OS permissions, can read credentials and messages, and can
start background work. Restart Lite to stop the worker after revoking trust.
Lite enables local tools, events and commands on Full access turns. It skips
extension loading for delegated tasks and ignores Space extension directories.
Interactive terminal UI is unavailable in Lite.

Choose **Install from npm** and enter `npm:pi-web-access`, a scoped name,
or an exact version such as `npm:pi-web-access@0.48.0`. Lite uses npm on
your PATH to install dependencies separately for each package, with install
scripts disabled. Only the package’s `pi.extensions` files and directory
entries with an `index.ts` or `index.js` are loaded. Packages start disabled.
Expand a package to preview its first entry, update to latest, or uninstall.
Updating an enabled package asks for trust again.

After a Full access chat loads an extension, expand its row to see the tools
and commands it registered. Search by tool or command name. Use `/pi:name`
to invoke a command. Commands that need a terminal UI may not work in Lite.
For pi-web-access, expand Activity to see queries, counts and source domains.

### Sandboxed Agent tools and skills

With Agent enabled, install and approve the [image inspector](../../packages/plugin-sandbox/examples/lite-image-info)
in a Space. It reads PNG, JPEG, WebP, GIF, BMP and ICO dimensions from the first 64 KiB. Open an image with its File View or send
`/plugin:example.image-info:inspect photo.png` in a read-only chat.
Plugin skills appear under **Skills → Plugins**. The plugin's Features tab
lists its tools, file types and skill instructions. Re-enable the plugin
to review a revision installed from another Space.

For development verification, an unpackaged app accepts
`EIDOS_LITE_DEV_READONLY_ROOT=/absolute/protected/folder`. It matches the canonical
Space root exactly; other Spaces retain normal access. The protected Space opens
existing files and its existing metadata catalog without initialization or Graft
maintenance, rejects mutations, and keeps filter/sort edits in window memory.
For verification requiring zero source writes, run the whole development process
under an OS write-denial policy for that root. Keep the profile and `EIDOS_HOME`
outside it. Packaged apps ignore this development setting.

Files uses Hexis 0.8.0 to index each Space in the device’s local cache directory. Opening Files builds a missing

Plugin API 3.1 includes `sidebar/explorer` and `ctx.capabilities.filemeta` for native namespace file metadata, authorized by `workspace.filemeta`. The filemeta bridge uses `fs_meta_read` and `fs_meta_patch` (`metadata-api`). Development and tests can supply a locally built binary:

```bash
SQLITE_FS_META_PATH=/absolute/sqlite-fs-meta/target/debug/libfs_meta.dylib pnpm dev:eidos-lite
```

Use the platform's `.so` or `.dll` on Linux or Windows. Release verification uses the pinned published binaries without this override. Older binaries return an explicit unsupported error; they do not fall back to OS command-line tools.

Native resource integration tests require a freshly built CLI from this checkout:

```bash
cargo build --locked --bin eidos
EIDOS_PLUGIN_FS_TEST_BINARY="$PWD/target/debug/eidos" pnpm --filter @eidos.space/eidos-lite-desktop test src/main/plugins/plugin-filesystem.integration.test.ts
```

Without that explicit binary, the integration suite is skipped. Current native
transport verification is on macOS; Windows/reparse-point and Linux validation
must complete before enabling named resources across supported platforms.

> [!NOTE]
> Eidos Lite is the primary Eidos desktop product and the default target for
> new desktop development. For the product overview and quick start, begin at
> the [repository README](../../README.md). This document covers the detailed
> architecture and verification contract.

Local Spaces, editing, and version history require no account. Eidos Lite uses
Graft SDK 0.3.44 for durable merge state,
policy-governed SQLite resolution, sparse large-database merge execution,
cooperative cancellation, and safe retry/reopen behavior.
Eidos Sync remains an invite-only private preview: users
may join the waitlist, but Lite provisions or connects a Remote only after an
administrator grants `read_write` access.

Eidos Lite is an independent Electron application for opening an ordinary
folder as a Space and working with multiple `.eidos` files in that folder.
Its runtime is intentionally limited to the Eidos File, local filesystem,
history, account, and invite-only Sync boundaries documented here.

The independent package uses a checked-in Eidos Lite icon family for macOS,
Windows, and Linux. It preserves the official Eidos cube silhouette while
recoloring the mark with Lite's `#007284` cyan accent, so Lite remains visibly
part of the Eidos product family while retaining its own launcher identity. A
package contract test prevents builds from silently falling back to a generic
Electron icon, changing the Lite brand color, or losing the
`space.eidos.lite` identity.

### Navigation

The renderer uses typed hash routes in `src/renderer/navigation-history.ts`.
File paths are Space-relative and encoded as one URL segment. Tables, views,
and records use stable IDs:

| Content            | Route                                                          |
| ------------------ | -------------------------------------------------------------- |
| Home               | `#/`                                                           |
| Space              | `#/spaces/:spaceId`                                            |
| File               | `#/spaces/:spaceId/files/:path`                                |
| Table              | `#/spaces/:spaceId/files/:path/tables/:tableId`                |
| Record             | `#/spaces/:spaceId/files/:path/tables/:tableId/records/:rowId` |
| Working changes    | `#/spaces/:spaceId/changes/:path`                              |
| Historical changes | `#/spaces/:spaceId/history/:commitId/files/:path`              |
| Merge file         | `#/spaces/:spaceId/merge/files/:path`                          |
| Release notes      | `#/whats-new`                                                  |
| Settings section   | `#/settings/:section`                                          |

Table and record routes accept `view`; file routes accept `openWith` (`source`,
`wysiwyg`, or `preview`); historical comparisons accept `base`; release notes
accept `lang` (`en` or `zh-CN`). Diff and merge routes accept `table` for a table
name because Graft conflict/diff data identifies tables by name. Settings sections
are `preferences`, `files`, `account-sync`, `spaces`, `plugins`, `shortcuts`,
`updates`, and `about`.

Main-content navigation participates in browser history. Restoring a route reuses
open file sessions and does not push another history entry. Closing a record goes
back when its immediate predecessor is its table; otherwise it replaces the route
with that table. Records outside a saved view's filter can still be loaded by ID.
Sync/Versions panels, terminal visibility, menus, and selections remain UI state.
Saved view filters and sorting remain view metadata, rather than separate history
steps. Legacy `#/space/...` routes are accepted and canonicalized with replaceState.
Space routes are resolved within the Space attached to the Electron window; they
are not filesystem permissions or cross-Space launch requests.

In **Versions → Changes**, click a file to inspect its diff and check files to
save them as a separate version. All changes are selected initially. Folder
checkboxes include loaded descendants; load more results before selecting
additional files individually. Clearing the selection disables saving. Selected saves
capture current disk contents, leave other edits pending, and stay in Changes.
An `.eidos` file is selected as a whole; table and row staging is not exposed.
Include newly added attachments when saving Markdown that references them.
Automatic checkpoints pause while Changes is open. Existing staged files outside
the selection block a selected save; failed saves retain staging for retry.

The **Versions → History** sidebar defaults to **All versions**. Open a document
and select **Current document** to filter history in the same panel. History
follows the current exact path along first parents; renames are not followed.
Each SDK page scans at most 100 comparisons and 8 MiB of metadata, returning up
to 50 versions without reading file bodies. Opening history automatically crosses
sparse pages until it finds 20 versions, reaches the end, or consumes 20 pages,
128 MiB of metadata or two seconds (checked between requests). It retries transient
cancellation at most twice. **Load older versions** continues another bounded
batch when needed. Closing stops pagination. Selecting a document version loads
its diff lazily in the main work area, comparing it with its parent checkpoint.
Text versions up to 1 MiB can be restored or saved as copies. Restore first saves
the current disk text and any draft to uniquely named sibling recovery files,
then writes through Lite's revision-checked text save path. A missing target is
created exclusively; a deletion entry can recover its parent content.
HEAD, the Graft index and unrelated documents remain unchanged. History requires
Local versioning; enabling it does not recover edits made before recording began.
Restoring briefly pauses Lite draft saves. Disk revision checks detect intervening edits,
but the filesystem does not provide atomic content-CAS against arbitrary external
writers. A failed restore preserves recovery copies.

The current architecture slice supports local editing through an explicit
runtime mutation whitelist. The right-hand editor composes the same
`eidos-file-ui` View, Query, Fields, and Sheet controls as `eidos-file-web`,
while the left-hand Space Explorer uses the path-first `@pierre/trees` model.
The shared Sheet-create surface also imports CSV into a new table with local
preview and field inference, while View and Sheet context menus export CSV
through the same paged UI helper and a native Desktop save dialog.
The Explorer is collapsible, pointer/keyboard resizable, and remembers its
width; active file identity lives in one compact titlebar. Lite intentionally
has no multi-tab file UI: it displays one rich Eidos File and retains only the
three most recently used files in an in-memory LRU. The Explorer supports New
Eidos File, New Folder, rename, move, copy, recoverable Trash delete, and
ordinary-file import through the Space operation gate. New/Open/Recent Space
keeps the project model as normal user-owned folders. It proves the multi-file
Space model, isolated native runtimes, operation gating,
account-free Local versioning, row-aware Changes, History, forward-only
whole-Space restore, and whole-Space Graft push/clone within one focused
application. Its service environment is one typed preset: development
and unsigned packages use official staging, while an explicit production build
selects the production account/Billing and Hosted Remote origins together. The
compiled main bundle carries a verified environment manifest, and packaged
applications ignore inherited environment overrides so a release cannot drift
to staging after packaging. The
Sync/Clone entry points now expose an independent Lite OAuth PKCE control plane,
OS-encrypted environment-scoped credentials, and a strict signed-out gate;
after login, main binds every issued or refreshed token to one stable local
device, reads the narrow Sync access grant, and enables provisioning only for
`read_write`. The first whole-Space push is serialized through the operation
gate, and Lite records a connected Remote only after Graft push plus native
worktree validation succeed. The staging account service implements the
independent Lite OAuth client and device contract, and the disposable real
OAuth + Hosted Remote acceptance is part of the operational verification
ladder. Clone now lists only account-owned Hosted Spaces, materializes into a
journaled hidden sibling, validates every Eidos File, and atomically publishes
the selected ordinary folder. Connected Spaces expose separate **Check remote
updates** (Fetch), **Receive updates** (Pull), and **Upload versions** (Push):
fetch remains handle-safe, the structured Local/Hosted/common-ancestor
relation is checked before materialization, pull runs behind full handle
close/validate/reopen, and push is allowed only for `read_write`. Upload sends
saved versions without saving or staging working-file changes; receiving
requires local changes to be saved first and never uploads afterward. The panel
separates local file changes from pending version counts and shows the last
remote check time. An unchecked or offline Space is not reported as synced. Divergence
opens an explicit reviewed merge workspace: text results are editable,
`.eidos` row choices use stable identities and Runtime validation, and binary
paths require a side choice or the existing two-Recovery-Space exit. The merge
state survives an application restart and never turns Sync into an implicit
winner selection. For supported conflicts in the eight canonical `eidos__*`
tables, Graft now creates a restart-safe semantic-provider workspace and Eidos
Runtime applies the deterministic system-metadata policy automatically. Unsafe
structural or dependency cases remain visible as Eidos domain conflicts.

The installer associates `.eidos` with Eidos Lite. A shell-opened file is
validated as an ordinary non-symlink file. Lite first reuses the deepest open
or recent canonical Space that contains it; an otherwise unknown file uses its
parent folder as the Space. The file is then selected. A second launch for the
same canonical Space focuses the existing window and reuses its three-entry
runtime LRU. Lite also registers `eidos-lite://plugins/install/<plugin-id>`
for plugin installation from the community marketplace. The link opens Plugin
settings, downloads the package from the registry, verifies it, and asks for
confirmation before installation. Lite does not create a repository for one
file inside an already known Space or add a multi-tab surface.

The installer also associates `.eidos-plugin` packages with Lite. Double-click a
package to review its name, version and permissions, then choose Install or Update.
An installed manifest ID selects Update, regardless of the archive filename.
Cancellation and invalid packages preserve the installed version. Installation is
device-wide and does not enable a new plugin in a Space; updates preserve each
Space's enablement. This works with Lite closed or running, and multiple packages
are reviewed one at a time. File associations require an installed desktop build;
running the development server alone does not register them with the OS.

Ordinary `.md` and `.markdown` files use document-local image storage. Pasting
an image in either Source or Rich text mode writes verified raster bytes to the
document's sibling `assets/` folder, allocates a collision-safe portable name,
and inserts a document-relative Markdown URL. Relative images are resolved
through a main-owned, path-confined preview service; renderer code receives no
raw filesystem path or handle. The import runs through the Space mutation gate
and participates in whole-Space history and Sync. Content fields intentionally
remain outside this filesystem attachment policy.

Drag an existing file from the Space Explorer tree onto a Markdown document to
reference it at the pointer position. Ordinary files become clickable links;
images appear directly. This works in both Rich text and Source, in the main
editor or the file sidebar. Source inserts the corresponding Markdown. Dragging
several selected files keeps their order and is one undo step. The original files
stay in place and are reused without copying. A drag belongs to its originating
Space; switching the target document while files are being resolved cancels it.

Drop ordinary files from the system file manager onto a Space Explorer folder
or its blank root area to copy them into that location. Sources remain intact;
existing destinations and duplicate names within a batch are rejected. Imported
files are available to file search as soon as import completes. In Rich text,
type `[[` to find an existing file. An image offers **Insert link** (a clickable
reference) and **Insert image** (an image block using the same file). Use the
arrow keys and Enter/Tab or click either option. The image action writes standard
Markdown with a `/` URL rooted in this Space, never an OS absolute path. It
resolves that exact file, including when other folders contain the same name;
a missing target stays unavailable. Source mode supports editing the Markdown
directly but does not show this completion menu. `![[...]]` remains literal text.

Packaged staging acceptance has exercised this exact UI path with the resident
SDK: whole-Space push, cold clone into a second ordinary folder, and pull while
an Eidos File editor handle was open all completed with full validation and
runtime reopen. Production remains a separate, explicitly authorized gate.

Ahead+behind Sync now offers two explicit recovery paths without changing the
divergent Space: copy Local ordinary files into a disconnected Recovery Space,
or cold-clone Hosted into a separate connected folder. Both publish atomically
into a new user-selected directory and open a new window. Sync also reports its
actual authorization, fetch, analysis, drain/close, pull, validation, reopen,
and push phases with main-process elapsed timing.

Source development and focused compatibility tests can optionally use a local
Graft SDK build without changing production package resolution:

```bash
EIDOS_LITE_GRAFT_SDK_PATH=/absolute/path/to/graft/packages/graft-sdk \
  pnpm dev:eidos-lite
```

For repeated local development, put the same `EIDOS_LITE_GRAFT_SDK_PATH`
setting in `apps/eidos-lite-desktop/.env.development.local` (gitignored), then
run `pnpm dev:eidos-lite` normally. Build the SDK in that checkout first with
`pnpm --dir packages/graft-sdk build:native`. Restart the development app after
rebuilding its native SDK. An explicit shell setting takes precedence over the
local environment file. If the configured path no longer exists, the dev server
and merge demo warn and use the installed SDK. An existing checkout still
needs a working native build.

Packaged production builds reject this development override and always resolve
the pinned published SDK.

**Disconnect cloud sync** removes the current Space's cloud connection while
retaining its local files, unsaved edits and Graft history. It remains available
when the cloud repository is missing or the network is unavailable. After
confirming, enable Sync in the same folder to create a new encrypted cloud
repository. Existing cloud copies and other devices keep their own connections.

Expected Sync failures now cross preload as a typed result rather than an
Electron exception string. Main classifies offline/service, sign-in or revoked
device, entitlement, storage quota, protocol version, missing/conflicting
Remote, persistence failure, and isolated Sync-process crash. The panel always
states that Local files are safe and offers the matching retry, sign-in,
account, update, re-clone, History, or work-locally action. Credentials and raw
Remote diagnostics never enter renderer state.

A connected Space has one main-owned background remote-check item. Creating a
local checkpoint schedules Fetch only. Receiving and uploading require explicit
user actions, including after a failed attempt. Retryable remote-check
failures use a five-attempt bounded exponential schedule and honor a bounded
`Retry-After` floor, while account, entitlement, quota, protocol, repository,
and local-change gates pause for explicit action. Crash-safe queue state lives
outside the ordinary Space under Electron `userData` and contains no
credentials. The titlebar and Sync panel expose queued, running, retry-wait,
and paused states. Local-only Spaces still neither log in nor create a Sync
queue.

Graft runs through the `@eidos.space/graft@0.3.44` Node-API SDK contract.
The SDK and its five native packages use exact registry versions recorded in
the lockfile. Production and release builds reject local dependency overrides
and require the installed native addon to provide the encrypted-session API.
Opening a Space does not open or classify its repository. The root Explorer and
local Eidos File runtime become usable first; the first background or explicit
version operation lazily starts one Electron utility process and retains one
`RepositorySession` for that Space. Normal status, diff, history, checkpoint,
restore, push, and clone paths use only the SDK; Lite contains no Graft CLI
adapter, subprocess fallback, or bundled Graft CLI binary.

## Local development

From the repository root:

```bash
pnpm install
pnpm test:eidos-lite
pnpm --filter @eidos.space/eidos-lite-desktop test:performance
EIDOS_LITE_LARGE_REPOSITORY_ROOT=/path/to/large-space \
  pnpm test:eidos-lite:performance:large
pnpm smoke:eidos-lite-graft
pnpm smoke:eidos-lite-services
EIDOS_LITE_STAGING_ACCOUNT_STATE=/owner-only/path/to/smoke-account.json \
  pnpm smoke:eidos-lite-staging
pnpm build:eidos-lite
pnpm dev:eidos-lite
```

### Check a local Space against the Rust Runtime

After preparing the current native modules with `pnpm dev:eidos-lite`, close
the Space so its files are stable. From the repository root run

```bash
EIDOS_LITE_REGRESSION_SPACE=/absolute/path/to/space \
  pnpm --filter @eidos.space/eidos-lite-desktop verify:space
```

The opt-in check opens temporary copies of regular `.eidos` files, reads
table and saved-view pages and exercises edits in a separate test table.
The internal file catalog is checked without test writes. Symlinks are
skipped. Active SQLite journals or concurrent changes fail the check.
The report includes relative file names on failure. Keep it private.

### Repeatable merge UI demo

Run `pnpm demo:eidos-lite:merge` from the repository root. The command creates
five offline merge scenarios, validates the conflicts, and starts
`pnpm dev:eidos-lite` with a separate user profile. The scenarios cover text
edits, deletion of a parent directory, conflicting row cells, a field rename,
and compatible View changes that the Runtime can merge automatically.

Quit the development app before starting another round. Each invocation creates
a new run and preserves earlier results, including completed or aborted merges.
The output folder contains macOS and Windows launchers for starting another
round, plus `CURRENT.txt` and `latest.json` pointing to the latest Demo Space.
After opening, expect four unresolved files and one automatically resolved file.

To exercise the engine workflow against private copies of a generated run:

```sh
pnpm verify:eidos-lite:merge-demo /absolute/path/to/runs/<run>
```

The verifier leaves the interactive Demo unchanged. It checks automatic merge
after Undo/reopen, schema decisions followed by record choices, preservation of
both sides' inserted records, deleted directories, independent cell choices,
manual text, stale-token rejection, Complete Merge, Abort, and canonical File
validation. Results are saved under that run's `verification-*/report.json`.

The default output is `~/eidos-lite-demos/merge-conflicts`. Use `--output <folder>`
or `EIDOS_LITE_MERGE_DEMO_ROOT` in `.env.development.local` to choose another
location outside existing Graft repositories. The local `fs://` remote currently
requires an output path without whitespace. `--create-only` prepares a run
without launching the UI. The demo reads the same development SDK override as
Vite; unpublished SDK testing uses the documented `EIDOS_LITE_GRAFT_SDK_PATH`
setting. No cloud account is needed.

Lite follows the system language by default and currently includes English and
Simplified Chinese. The preference in **Settings > Appearance > Language** also
drives the shared Eidos File editor and the native application menu/dialogs.
Settings uses a persistent category sidebar so new configuration surfaces do
not lengthen one scrolling form. **Settings > Keyboard Shortcuts** records,
clears, conflict-checks, and restores workspace commands plus table-area view,
table, and cell-action bindings; changes are persisted with the other Lite
preferences and apply to open workspace windows immediately.

The standard performance command generates 100k/1m-row Eidos Files and a 1m-row
CSV, then gates Table open/switch/scroll/query, row and field mutations, field
conversion, CSV analysis, import, and final local completion.

`pnpm dev:eidos-lite`, `pnpm build:eidos-lite`, and
`pnpm build:eidos-lite:dev` default to `staging.eidos.space` plus
`sync-staging.eidos.space`. Use `EIDOS_LITE_ENVIRONMENT=production` for a
one-run local override. Release automation must use
`pnpm build:eidos-lite:production`, whose compiled default is `eidos.space`
plus `sync.eidos.space`. Values other than `staging` and `production` fail at
startup; Lite does not accept custom account, Billing, or Remote origins.

The real-Graft test uses the same resident SDK as the packaged application.

For an unsigned unpacked application and its process-boundary smoke:

```bash
pnpm build:eidos-lite:dev
pnpm smoke:eidos-lite-packaged
```

Packaging includes the platform-specific published Node-API package outside
ASAR for the utility process. Lite does not bundle, spawn, or search for the
Graft CLI.
The packaged smoke first opens a real empty Space, creates the first `.eidos`
file from the onboarding action, and requires the canonical editor to open it.
Before that it measures process launch through a usable Welcome renderer; it
also measures each tree click through main and the utility process to the
rendered canonical editor.
The smoke also generates a real 100,000-row Eidos File through the native
runtime, records preparation separately, and gates Explorer-to-sized-Grid
canvas first frame without treating that single frame as a scrolling P95.
It then performs real row mutations, asserts the canonical shared editor
controls and the staging service projection, opens four canonical paths
through the Pierre Shadow DOM and verifies the three-entry LRU, exercises the
same-window file-association route,
Explorer file lifecycle, resizes, collapses, and reopens the Explorer,
initializes Local versioning, reads row-aware Changes and History, creates and
restores whole-Space checkpoints, verifies the canonical CSV actions plus a
real preview/import in the isolated file runtime, and verifies that file
runtimes reopen with both checkpointed and restored data. It then injects 14 expected Sync
failure classes behind the packaged IPC boundary and requires every result to
be classified, actionable, Local-safe, and timed while the same open SQLite
runtime remains usable. It also requires typed queue status for every failure
and lets the final transient fault perform one real scheduled retry before
pausing safely. It opens the Eidos Sync panel from the real
packaged renderer and verifies the staging environment, signed-out state, login
action, no-provisioning gate, and the typed Clone/Sync preload surface without
opening a browser or mutating an external service.
Before exit, the main-owned smoke probe force-terminates a resident Eidos File
utility process, reuses the same opaque session, and requires the reopened
runtime to preserve the committed file identity, revision, table identities,
and row counts. It separately repeats the crash/reopen gate for the resident
Graft SDK utility process.

See [Architecture](./docs/ARCHITECTURE.md), the
[merge schema compatibility matrix](./docs/MERGE-SCHEMA-COMPATIBILITY.md),
[theme specification](./docs/THEME-SPEC.md), [Operations](./docs/OPERATIONS.md), and the
[install/upgrade/rollback runbook](./docs/RELEASE-RUNBOOK.md). The current
internal-candidate verdict, evidence, and explicit Public v1 gates live in
[Delivery status](./docs/DELIVERY-STATUS.md).

Production releases use the independent `lite-v*` tag namespace and
`.github/workflows/build-and-release-eidos-lite.yml`. The full version/channel,
signing prerequisites, architecture-specific update feeds, verification, and
rollback procedure are documented in the
[release runbook](./docs/RELEASE-RUNBOOK.md).

## Encrypted cloud Sync

macOS, Windows, and Linux builds use end-to-end encryption for new cloud
connections. The account and Sync service must belong to the same official
environment. Mobile and browser clients do not implement this cloud
encryption flow. Missing native support, passwords, or encrypted service
capabilities stop the operation instead of falling back to plaintext.
Existing ordinary connections remain usable with their original profile.

Set a **Sync password** when enabling Sync for the first time, or in
**Settings → Account & Services → Sync** when password storage is supported.
First connection creates local version history and the initial checkpoint
automatically. Each Space has an independently generated key and encrypted
repository identity. On another computer, sign in to the same account, select a
Space in
**Open synced Space**, enter the same password, and choose a new destination
folder. A saved default password can be used directly; a Space with a different
password can be opened by entering its own password. A failed password attempt
does not publish the incomplete destination and can be retried.

On macOS and Linux with a supported system keyring, creating, restoring, or
unlocking an encrypted Space can save its password securely on this device, so
Sync can resume after an application restart. Windows uses session-only passwords
and does not persist a default sync password. When a password cannot be saved,
enter it again after restarting. Every Space retains independent
encryption and a separate remembered entry, bound to the app, environment/account,
remote identity, and local Space path. Changing the password in Settings affects
new connections only; it does not rotate existing passwords or delete existing
remembered Space entries. Before connecting, Sync shows the file count, total
size, and exclusions. Hidden files, supported large files, and filenames do not
require extra confirmation. Files larger than 1 GiB, symbolic links, and unsupported
entries must be resolved before connecting. Files already in version history
remain included even when they match ignore rules; the panel explains these
entries without requiring confirmation. Sync rechecks the file manifest before
connecting and asks for another check if the files have changed.

When remembering is available, Lite stores an OS-protected copy of the Sync
password,
not a plaintext password or an exported native root key. Electron `safeStorage`
uses the system credential store; unsupported or weak Linux `basic_text`
backends disable remembering rather than falling back to plaintext. Credential
ciphertext is owner-only, outside the Space, and never part of Sync. Unsigned
development builds do not prove production signing or Keychain access isolation.

The Sync panel shows password entry only when the encrypted session needs to be
unlocked. Manage the default Sync password in Settings. System suspend, and
screen lock on macOS and Windows, drain active sessions and pause automatic
unlocking. After wake and, on macOS and Windows, screen unlock, Lite resumes using securely saved
passwords; session-only use needs password entry again. Linux screen lock alone
does not clear the Sync session; quit Lite or sign out to clear it. Sign-out
clears live keys and blocks automatic loading;
remembered entries remain account-bound and are usable again only after an
explicit sign-in. Local files remain readable and editable while Sync is locked
or signed out. The service cannot recover the sync password; resetting the
account password does not recover encrypted contents. If the password is lost,
preserve any readable local copy before reinstalling or clearing application
data. Lite does not expose per-Space password rotation. Local SQLite files and
attachments are not encrypted at rest by this feature.

Encrypted connection recovery state may be updated during unlock. After a
binary downgrade, an older release may refuse to resume that connection.
Preserve the private state and reinstall a compatible newer Lite version;
do not clear encryption checkpoints or journals as a downgrade workaround.

The service sees the account, cloud Space display name, opaque repository and
version relationships, sizes, and request timing. File contents, paths, branch
names, and version messages are encrypted. Cloud quota includes historical
objects and encryption overhead, so deleting a current file does not immediately
reclaim its historical storage.

Manage and delete cloud repositories in
[Account → Sync → Repositories](https://eidos.space/account?tab=sync&view=repositories).
Deletion permanently removes the selected cloud files and history after active
requests drain; local files and local history remain available. Cloud storage
usage updates after cleanup completes. The [English](https://docs.eidos.space/user-guide/sync/)
and [Chinese](https://docs.eidos.space/zh-cn/user-guide/sync/) user guides describe
normal connection, saved-version transfer, password, and recovery workflows.

Source-candidate development prepares a release-optimized native addon from the
digest-verified snapshot in `vendor/graft-e2ee`; Rust and a native toolchain are
required for that build. See its README for provenance. A production-targeted
source build does not establish that the client dependency is published, the
Worker deployed, or a signed app delivered. Use the release runbook and encrypted
operations acceptance gates for those claims.

For an isolated, real-service validation, place an authorized staging Sync token
in an owner-only file, then launch from the repository root:

```bash
EIDOS_LITE_ENVIRONMENT=staging \
EIDOS_LITE_STAGING_TOKEN_FILE=/absolute/owner-only/token-file \
EIDOS_LITE_STAGING_E2EE_RESULT=/absolute/report.json \
pnpm dev:eidos-lite
```

This development-only runner creates a new staging remote and temporary local
fixtures. Independent Electron utility processes and private state directories
exercise initial publication, a later encrypted checkpoint, wrong-password
rejection, restored SQLite rows and attachment hashes, a second-device checkpoint
pulled back to the original device, and session locking. It
does not replace a two-physical-device compatibility test. Reports contain no
passwords or account tokens; keep the token file out of the repository and remove
it after testing. Test remotes and fixture directories are retained for inspection.

To validate remembered unlock across two real Electron application launches,
set `EIDOS_LITE_STAGING_REMEMBER_UNLOCK=1` for the enrollment run. For a second
launch, set `EIDOS_LITE_STAGING_REMEMBER_ENROLLMENT` to its passed report and use a
different result path in the same directory, keeping the private app data path
stable. The second run receives no Sync password: it verifies automatic unlock,
SQLite and attachment hashes, explicit-lock admission, and forgetting. Instead
of a raw-token file, `EIDOS_LITE_STAGING_ACCOUNT_STATE` may point to the existing
owner-only staging `oauth-session.bin`; the runner reads it through the system
protector and does not export or refresh the account's credentials. Close the
normal dev app and stop its Vite server before these isolated launches.
