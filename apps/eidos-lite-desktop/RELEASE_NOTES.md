## What's new

### Update file metadata with Pite

Ask Pite to check a file’s tags or give it a rating with `/pite:xmeta`. Pite uses the fields and options configured in your Space and checks values before saving. Updates require write access and Spark.

## Improvements

- **Model catalog** — Built-in providers refresh their model lists from the remote catalog in the background, and refreshing in **Settings → Models** forces an update. If the network refresh fails, the previously cached list stays available instead of leaving you with no models.
- **LAN sync** — You can invite a paired phone to open a specific Space. If you keep editing on the desktop while the phone connects, it can still start from the version you reviewed.

## Bug fixes

- **Record drafts** — Switching views or files while a record body edit was still unsaved could lose the edit (#457). Lite now saves the pending draft before navigating away.
- **Remote images** — Images loaded from URLs whose size isn't known upfront now display correctly, and Grid reuses generated thumbnails instead of regenerating them.
- **LAN transfers** — Lite clears temporary uploads when a file exceeds the size limit. Conflict messages identify the Space and device, and differences between device clocks no longer block a clean merge.
