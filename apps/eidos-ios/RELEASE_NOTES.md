# Eidos iOS 0.12.0

Build 12 requires iOS 17 or later. Install it over a previous TestFlight
build to keep your local Spaces. Use a copy of your Space when testing sync.

## A refreshed library and editing made for touch

The file home now switches between Files, Recent, and Favorites at the Space
root, with **New** and **Search** close at hand. Settings group the current
Space, sync, plugins, local history, appearance, and language in one place.

In a table, choose the table at the top and swipe through its View tabs. Tap
the active tab to manage Views. **Search**, **Filter**, **Sort**, and
**Fields** open directly from the toolbar. **Fields** shows the current
View's visibility and field order. Tap a text or number cell to edit it, then
save and move along the row. If saving fails, your draft stays on screen.
Markdown editing is tuned for touch, saves automatically, and preserves the
underlying source when you edit.

## Sync with your computer, clearer per Space

On the same Wi-Fi, open a Space in Eidos Lite and choose **Open on your
phone**, then scan the QR code in **Sync** or use **Use pairing code**. A
fresh code for a Space you already have syncs that local copy instead of
downloading it again, and the scanner in Sync can add another Space.

Each Space now shows its last successful sync, work waiting
to upload, or why attention is needed — for example authorization revoked, a
Space closed on the computer, a conflict to resolve on the desktop, or a
payload over the computer's 256 MiB single-request limit. Local files are
kept in these cases. Offline automatic receiving waits with backoff after
repeated failures instead of retrying immediately.

## Plugins you can browse offline

Plugin management now separates **Discover** from **Installed**. Read a
plugin's description and usage instructions and review its permissions
before installing. **Discover** tries the network catalog first, then falls
back to the last cached catalog and finally the catalog bundled with the
app, labeling which copy is on screen. Select an installed plugin to manage
it or check which file types it opens.

## TestFlight checks

Update from the previous TestFlight build and confirm your local Spaces are
still available offline. Switch between Files, Recent, and Favorites, then
edit a table cell and a Markdown note, close and reopen both, and check the
saved content.

Copy a disposable Space for sync testing. Pair with Eidos Lite on the same
network, download that Space, edit a record on the desktop, and sync again on
iOS. Then edit a file on iOS and verify it on the desktop. Try opening a
second Space from Sync and confirm the first Space is unchanged. If you use
plugins, browse **Discover** offline and confirm the bundled catalog is
labeled.

Keep the phone in the foreground and the desktop Space open during a
transfer. iOS decides when background
work runs, so use **Sync** when you need the latest changes immediately. True
sync conflicts are resolved on the desktop.
