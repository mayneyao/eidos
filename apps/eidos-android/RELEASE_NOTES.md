# Eidos Android 0.12.0

## A refreshed library, and editing made for touch

The library, settings, Sync, and plugin screens have a new layout. Files, recent items, and favorites sit in tabs at the Space root, with **New** and **Search** in the top bar.

In a table, choose the table at the top and swipe through its View tabs. Tap the active tab to manage Views. **Search**, **Filter**, **Sort**, and **Fields** now open directly from the toolbar. Tap a text or number cell to edit it, then save and move along the row. If saving fails, your draft stays on screen. Markdown editing is tuned for touch and saves automatically, while preserving the underlying source when you edit.

## Undo a deletion, and look back at a file

Files deleted on this phone now go to a per-Space Trash kept on the device, outside the synchronized Space. Restore an item to its original place — or keep both copies when a file with the same name is already there — or delete it permanently. Emptying Trash asks for confirmation first.

Long-press a file, or open its editor menu, and choose **File history** to see its saved versions grouped by date. Viewing a version shows its commit ID and time and leaves the working file untouched. Markdown versions up to 256 KiB can be read when their contents are available locally. The latest version may not include edits made after the last checkpoint.

## Sync and plugins, clearer per Space

In **Sync**, **Receive updates automatically** now controls foreground and background downloads for the current Space only. Turning it off leaves other Spaces and manual **Sync now** available. Status and recovery messages name the computer and Space involved, and offline retries back off instead of repeating immediately.

Plugin **Discover** ships with a bundled catalog. Search by name, description, or ID, filter by category, and read each plugin's description and usage instructions before installing. In **Installed**, **Manage** covers permissions, supported file extensions, opening a page, and uninstalling.

## Install and testing scope

Download `eidos-android-0.12.0.apk` and check it against `SHA256SUMS`. Install it over 0.11.2 to keep your local Spaces. The APK supports ARM64 and x86-64 and requires Android 9 or later.

Release checks cover unit tests, release lint, APK signing, and 16 KB alignment. Android’s battery and background activity settings can delay automatic updates. Use **Sync now** when you need the latest changes immediately.
