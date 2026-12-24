# Eidos iOS

Native SwiftUI host for a complete local Space, with bundled React Markdown and Eidos File editors in WKWebView. Files remain usable offline without an account.

## Install the public beta

Install TestFlight from the App Store on your iPhone or iPad, then open the
[Eidos beta invitation](https://testflight.apple.com/join/3TtKPpVz) on that device.
Accept the invitation and tap **Install** in TestFlight.

## Using the app

The native interface and bundled editors support English and Chinese. In the
file browser, open **Space actions → Language** and choose **Follow system**,
**中文**, or **English**. The default is **Follow system**: Chinese for `zh`
system languages and English for all others. The app remembers your choice and
applies it without reopening the Space. The share extension uses the same
language preference.

This README uses English interface labels.

To remove a local Space, open its name menu and choose **Delete this Space's local data**.
After confirming, authenticate with Face ID, Touch ID, or the device passcode.
Cancellation or unavailable device authentication leaves the Space intact.
Local files, history, drafts and sync associations are removed; paired devices
and copies on other devices remain. Deleting the last Space creates a new empty one.

## Build and run

Requires Xcode 15.4 or newer with an installed iOS simulator, XcodeGen, Rust, and the repository's pnpm dependencies. The build does not install tools or download simulator runtimes.

```bash
pnpm install
rustup toolchain install 1.99.0
rustup target add --toolchain 1.99.0 aarch64-apple-ios-sim
bash apps/eidos-ios/scripts/build.sh
open apps/eidos-ios/EidosIOS.xcodeproj
```

Select the `EidosIOS` scheme and an Apple Silicon iOS simulator in Xcode. The generated project and build output are ignored; `project.yml` is the project source. To install from the command line, use an existing simulator UUID:

```bash
xcrun simctl install <simulator-uuid> apps/eidos-ios/build/DerivedData/Build/Products/Debug-iphonesimulator/EidosIOS.app
xcrun simctl launch <simulator-uuid> space.eidos.ios
```

Simulator builds use ad-hoc signing so Keychain works during testing. Physical-device builds require the explicit `aarch64-apple-ios` Rust target, `bash apps/eidos-ios/scripts/build.sh iphoneos`, and your own signing configuration, including the `group.space.eidos.ios` App Group for both app and share extension. Intel simulator builds are not configured.

### TestFlight packaging

Versions are defined by `MARKETING_VERSION` and `CURRENT_PROJECT_VERSION` in
`project.yml`; both the app and share extension inherit these values. Increment
the build number for each upload. Keep `RELEASE_NOTES.md` aligned with the
candidate. The app and extension include privacy manifests for the required
reason APIs they use.

After preparing the device native library and editor assets, generate the Xcode
project and archive the `EidosIOS` scheme with the Release configuration and a
generic iOS destination. Set `DEVELOPMENT_TEAM` to your Apple developer team and
use automatic signing for both targets. Export with the `app-store-connect`
method, then upload using Xcode Organizer or `xcodebuild -exportArchive` with
an upload destination. Signing credentials belong in the local keychain or
secure CI secrets, never in this repository.

A successful archive or upload does not mean a build is available to testers.
Confirm Apple processing, export-compliance status, and TestFlight group access
in App Store Connect before distributing a testing link. External testing may
also require Beta App Review.

## Local workflow

- Use **Add file** to create a Markdown note, Eidos File, or folder in the current directory, or import a file up to 64 MiB through the system picker. Import copies the file into the app's local Space without replacing existing files; it does not edit the provider's original.
- Browse folders and use **Up** to return. Search covers filenames, nested Markdown text and canonical Runtime records; record results open the matching table with its search applied. Long-press a file to favorite, rename, export a snapshot, or move it to the private recycle bin. **Space actions → Trash** restores files and folders without overwriting conflicting names. Folder import/export copies visible files and rejects symlinks and live SQLite WAL files.
- Markdown opens directly in the editor (up to 2 MiB). Changes coalesce into automatic saves; **Back** and background transitions flush pending writes. Native storage writes a private recovery draft before each atomic save. Reopening restores the draft with its original digest. Conflicting external edits remain intact: retain the draft, retry, or explicitly discard it to reload disk content.
- Eidos File uses the shared table, record, and built-in View editors. New records remain private drafts until **Save record**; unfinished drafts resume on reopening. Calendar date-field selection and layout settings live in View configuration. Record actions open in a bottom sheet. The native bridge never accepts raw SQL from the WebView.
- The title menu creates and switches local Spaces, restoring the last selection on launch. Favorites, recent files, plugin enablement/settings and drafts are isolated per Space. Installed plugin packages are shared by the device. Enable a plugin under **Space actions → Plugins**; its declared navigation pages appear after **Files** and **Sync** in the bottom tabs, matching Android. Up to two plugin pages appear directly; with more pages, one remains direct and the rest appear under **More**. Switching tabs retains directory and page state. Opening a file hides the tabs until returning.
- The system share extension stages text, links, images and documents in the private shared inbox. Open **Incoming shares** to save to a folder or choose an Eidos File and fill a record. Share drafts survive closing the editor. If submission is interrupted, inspect the destination before discarding or retrying the draft.
- The app's Documents/Space directory is visible through iOS File Sharing. Import currently copies one file, not its sibling attachment directory. Local raster image references resolve inside the Space; remote images and active embedded content are blocked.

## Local Graft versions

Open **Space actions → Local history** to inspect local changes and save a checkpoint. A checkpoint captures the complete Space, including SQLite data, Markdown, and ordinary attachments. It requires no account or network. The screen lists the latest 50 commits. Opening history does not initialize a repository; saving the first version does. Recovery drafts and the recycle bin live outside the versioned Space.

Android and iOS share the portable Graft and semantic merge modules in `crates/eidos-mobile-host`. Runtime connections close before version operations, and the native storage queue serializes edits and checkpoints. The WebView cannot invoke Graft operations. An existing native merge blocks checkpoints. LAN conflicts are reviewed on the desktop; the phone keeps a normal editable local copy while awaiting resolution.

## LAN Sync

Transfer stages show Graft's transferred bytes, total bytes and percentage when
the total is available. Snapshot application and Space registration complete before
the Space becomes available. Sync does not scan database contents or run full
Eidos File validation. Files requiring unavailable host features, such as `fs_meta`,
are copied unchanged. Format and host capability errors are reported when opening
a file, without blocking the rest of the Space. Path safety checks still apply.

On the same Wi-Fi network, open the Space in Eidos Lite and choose **Open on your phone**.
On the phone, open **Sync** and scan the QR code or use **Use pairing code**.
This single-use code grants access to the selected Space. Keep it private.
The phone opens Files after the first download. Scanning a fresh code for the
same Space syncs the existing local copy. Use the scanner in Sync to add another
Space. Each Space remains available offline.

The current Space appears first. To browse other authorized Spaces, expand
the computer's Spaces or switch computers. A device pairing code from
**Settings → Devices** still requires desktop approval and a separate Space selection.

If the camera is unavailable or permission is denied, use the pairing-code fallback. The app creates a separate local copy and adds it to navigation only after full transfer and local snapshot application. An interrupted download stays outside normal navigation and reuses its directory on retry. Paired Spaces expose one sync action, transferred bytes, cancellation and the last confirmed transfer time. **Refresh devices** distinguishes an unavailable computer from an online computer whose Space is not open for sync. Keep the phone in the foreground and the desktop Space open on the same network; downloaded files remain usable offline. **Local history** provides manual checkpoints and recent history without another tab.

For device pairing, **Waiting for computer approval** identifies the computer. Accept the native Eidos Lite pairing dialog there. If the computer app is in the background, click its system notification or open **Settings → Devices**. Cancel or return from pairing to stop the wait and dismiss the pending desktop request when reachable. Rejection and expiry are reported separately; generate a new code to try again.

Pairing tries the invitation's LAN addresses and verifies the computer's pinned
certificate before sending the pairing ticket. If those addresses are unavailable,
Bonjour can locate the same computer, including for older invitations. Unsupported
VPN or virtual-interface addresses are never used for outgoing connections. If
pairing fails, check the local network and firewall and generate a new desktop code.

TLS pins the invited certificate; Bonjour only rediscovers its address. With no paired computer, Sync shows connection onboarding. Otherwise, the device picker selects one computer and the list below shows only its Spaces. Downloaded Spaces offer **Sync** and retain their local copies when offline; other offered Spaces show **Download**. Each Space menu opens its files or **Local history**. Use **Connect new device** in the picker to pair another computer; **Manage this device** contains removal. Browsing a paired computer does not require the originally paired Space to remain open. After a restart or address change, sync tries saved endpoints and Bonjour candidates concurrently, using the first connection that verifies the pinned identity. While Sync is open, device and network changes trigger a refresh, with a periodic fallback. Stop interrupts both requests and discovery. Disconnecting a Space or removing a computer preserves local files and history. Each phone uploads its checkpoint to a private incoming Remote; the desktop automatically merges compatible changes and publishes validated history. For a true conflict, the phone retains its files and directs you to **Sync** on the desktop. Resolve it there, then tap **Sync now** on the phone. Phone edits made while waiting are included in the next attempt. Conflict handling never records a successful sync time or opens a whole-file choice UI on the phone.

The standard build uses Rust 1.99.0 and the same pinned, patched Graft source as Android. The dependency and Rust workspace are generated under ignored `build/native-workspace`, without changing Cargo's shared Git cache. Patch application is isolated from the parent repository and verified before building. See the [Mobile LAN v1 checklist](ALIGNMENT.md) for verification and outstanding device gates.

Device Sync uses Graft's shared `fetch_for_checkout` operation to plan missing
external files and SQLite snapshots together before downloading their bodies.
The UI shows “Fetching manifest”, then “Downloading data” once the native total is planned, and
“Writing files” only after target data has been downloaded and verified. Download
progress then uses a fixed compressed-byte total across all databases, excluding
cached frames and counting shared frames once. Metadata and snapshots share one
operation counter. Until the plan is known, the UI shows preparation and received
bytes instead of a percentage based on an expanding denominator. After download, the snapshot is written and the Space is registered without
scanning database contents.

### Automatic committed updates

Downloaded, paired Spaces check for committed desktop updates after launch or
resume and every minute while idle. The existing `BGProcessingTask` also attempts
these pulls when iOS grants background execution. iOS chooses when it runs;
15 minutes is only the earliest requested start, with no delivery deadline.
Expiry, opening an editor, and foreground transitions cancel background work.
See [Apple's background strategies](https://developer.apple.com/documentation/backgroundtasks/choosing-background-strategies-for-your-app).

Automatic checkout requires a clean local fast-forward, no private recovery
drafts, and no mounted editor/plugin sessions. It rechecks after transfer under
the storage queue, pins both heads, and never saves versions, merges or sends
phone changes. Success refreshes file and Sync lists without opening an editor
or taking focus. Use manual Sync to send local changes and continue conflict
review. Older desktop gateways without `/updates` quietly defer automatic pulls.

Local Network permission must already be granted through foreground pairing.
Apple denies a background request while permission is undetermined; see
[local network privacy](https://developer.apple.com/documentation/technotes/tn3179-understanding-local-network-privacy).
No immediate update is promised while suspended, force-quit, permission-denied,
offline or restricted by iOS. Real device background launch/expiry and locked
device behavior remain acceptance checks.

Account login, official cloud Sync and Publish (publishing files to the web) entry points are hidden from the mobile UI. Publish has no reachable flow on mobile — no file-menu, editor, shortcut or deep-link entry — while existing publications, local files and bindings are preserved.
Phone-to-phone sync and Internet relay are outside this version; see [ALIGNMENT.md](ALIGNMENT.md).

## Custom Graft servers

Open **Sync → Custom server** to use your own server without an Eidos account.
Enter the server origin (for example `https://graft.example.com`) and the server
access key, then browse its Spaces. Personal Graft servers use the same discovery,
repository list and encrypted identity contract as Eidos Lite. Select an existing
Space and enter its sync password to download it into a separate local Space, or
choose **Enable sync for this Space** to create a new encrypted repository and
upload the current local Space. Access keys and sync passwords are kept in the
device Keychain, outside Space files and separate from account and LAN pairing
credentials. A failed password or changed encryption identity preserves the
existing connection and files.

Use **Sync now** to save a local version, receive remote changes and send the
result. Conflicting histories retain both sides and open **Review and merge**;
they are never silently replaced. **Disconnect this Space from the server**
removes its connection and credentials while retaining local files and history.
Downloads stay outside the Space list until transfer succeeds; retry uses the
same isolated destination. Keep the app in the foreground during transfer.

Encrypted repositories require HTTPS; the pinned SDK permits HTTP only on
loopback addresses for local testing. The advanced plain-repository section also
accepts complete HTTP or HTTPS Graft repository URLs and an optional token,
including LAN addresses. HTTP sends the token and plain repository content
without transport encryption. Initial publication to an empty plain repository
uses **Send local version**; a server with newer history rejects overwriting it.
The iOS networking exception permits explicitly configured arbitrary HTTP
origins for server discovery; account endpoints remain HTTPS-only.

## Architecture

`Sources/` owns the file picker, sandboxed local Space, atomic Markdown writes, navigation, and WKWebView resource/message boundaries. `web/` owns the iOS entry point, using `@eidos.space/markdown`, `@eidos.space/eidos-file-ui`, and the Serve Runtime client adapter. Its initial shell was copied from the Android embedded editor; it is independent of Android assets and JNI builds. Shared editor behavior remains in the shared packages.

`crates/eidos-mobile-host` produces the C static library with its `ffi` feature in the repository-root Rust workspace. It shares Runtime sessions and Graft orchestration with Android; JNI remains Android-only. A dedicated Rust thread keeps SQLite and QuickJS sessions alive across calls, including authenticated cursors and schema plans. The committed canonical QuickJS bundle provides Eidos File semantics; Swift does not implement field conversion, querying, validation, or revision rules.

The build explicitly enables `ffi,planned-transfer-progress` against the pinned upstream
Graft mirror. Rust output lives in the root `target/<target>/release/`; the script
copies `libeidos_mobile_host.a` into `build/native/<platform>/` for Xcode. The
canonical QuickJS bundle lives in `packages/eidos-file/generated/quickjs/`.

`eidos://app/editor/` serves only bundled editor resources. `eidos://app/document/` serves supported local raster images with canonical path and symlink containment checks. Only main-frame editor messages are accepted; the native side selects the open file and allowlists Runtime operations. External HTTP(S) links open through the system, outside the editor.

## Validation

Run these commands from the repository root:

```bash
pnpm --filter @eidos.space/ios-editor typecheck
pnpm --filter @eidos.space/ios-editor build:web
cargo fmt --all --check
cargo clippy -p eidos-mobile-host --features ffi --all-targets --locked -- -D warnings
npm ci --prefix scripts/fixtures/graft-remote --ignore-scripts --no-audit --no-fund
node scripts/fixtures/mobile-custom-sync-server.mjs --check
cargo test -p eidos-mobile-host --features ffi --locked
xcodebuild -project apps/eidos-ios/EidosIOS.xcodeproj -scheme EidosIOS \
  -destination 'platform=iOS Simulator,id=<simulator-uuid>' \
  -derivedDataPath apps/eidos-ios/build/DerivedData test
```

The Cargo encrypted Sync test uses the [fixture-owned official Graft service](../../scripts/fixtures/graft-remote/README.md).
Use the repository's `.node-version`; its separate locked npm installation is
required even after `pnpm install`. The test never installs dependencies itself.

Tests cover local saves, stale-digest recovery, folder transfer, native Runtime validation, Graft divergence/reopen/resolution, Space selection, real WKWebView editing and share-draft submission. A disposable desktop peer fixture tests pinned-TLS transfer in both directions. Some XCUITest WebView accessibility queries currently fail on the simulator; the full UI suite is not a passing gate yet.

## Android alignment

| Area                                    | iOS status                                                                                                                         |
| --------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| Bundled Markdown and Eidos File editors | Shared components, built-in Views, touch toolbar, schema-ready initialization                                                      |
| Local files                             | Folder browsing/creation and transfer, file import/export, rename, recoverable trash                                               |
| Recovery                                | Markdown, new-record and share drafts persisted outside Space                                                                      |
| Search                                  | Global filename, Markdown and Runtime record search; native result sheet                                                           |
| Local Graft                             | Offline checkpoints and latest 50 versions                                                                                         |
| LAN Sync                                | Pinned desktop pairing, isolated downloads, foreground transfer and desktop conflict continuation                                  |
| Attachments and sharing                 | Separate photo/document pickers, attachment management, share inbox and record destinations                                        |
| Plugins                                 | Native SwiftUI management; WebView document/table/page views, actions, settings and native connections; plugin themes are disabled |

## Current boundaries

Switch between files, recent items and favorites in the file browser. In an
`.eidos` file, select a table at the top and swipe through its View tabs.
Tap the active tab to manage Views. Tap a text or number cell to edit it,
then use the adjacent field names to save and move along the row. If saving
fails, the editor keeps your draft in place.

Search, Filter, Sort and Fields open directly from the toolbar. **Fields**
opens a bottom sheet for the current View's visibility and field order.
Tap a field for its shared property editor, or create one from the list. Back
returns to the same list and search. Field property changes save immediately
through the canonical Runtime; deletion requires confirmation.

Markdown and record File fields can import images and files through the system picker. Imports are stored beside the document under `assets/`, with at most 100 files, 64 MB per file and 128 MB per batch. Eidos File entries are allocated by the canonical Runtime.

This is an experimental host, not a verified App Store release. No service deployment is part of this application build. The recycle bin is app-private and is not a synchronized deletion history.

Open **Space actions → Plugins** to review permissions and install plugins. Successful
installation enables the plugin in the originating Space. Updated packages need
fresh enablement in other Spaces. If installation offers a default for a file
type, select the checkbox to use the plugin for ordinary opens of that type
in this Space. The file's **Open with** menu offers a one-time choice and a way
to restore the built-in default. See the
[shared mobile plugin host](../../packages/mobile-plugin-host/README.md).
The Discover catalog loads `plugins.mobile-v1.registry.json` from the network
first. A validated response replaces the on-disk last-good copy; when the
network is unavailable, offline, or returns malformed data, the app shows the
last cached catalog, then the mobile catalog bundled with the app, and labels
which copy is on screen. An explicitly configured preview catalog
(`EIDOS_MOBILE_REGISTRY_PREVIEW` / simulator market file) still takes
precedence. A successful but empty catalog shows an empty state.
Connection keys use Keychain and are never sent to guest JavaScript or stored
in the Space. Map and Chart views are available in the shared `.eidos` editor.

The native plugin page separates **Discover** (search and categories) from **Installed**
(Space-specific switches and plugin details). Select a result to read its
description and usage instructions. The install sheet lists the target Space,
permissions, and available file defaults. Select an installed plugin to manage
it or check which file types it opens. Both **Installed** and **More** offer
local package import. The file browser places search beside the create menu;
search opens a bottom sheet. **Space actions → Sort** offers name, modification time,
and file type in either direction, always keeping folders first. The order is
remembered across launches.

The file home uses a flat Favorites / Recent / Files list and a fixed full-width bottom navigation bar. File rows expose a More button; long press opens the same scrollable action sheet. Plugin management opens full screen, with details and permission reviews in native sheets. Markdown continues to use the shared WebView editor.

Only one document/scene is active at a time. Appearance is captured when opening a document. Do not replace an open `.eidos` database through Files; close the editor before external replacement. Back navigation flushes editor writes; abrupt process termination can still lose keystrokes that have not reached native draft storage. Single-file exports do not collect referenced attachments.
