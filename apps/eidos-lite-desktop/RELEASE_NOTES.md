## What's new

### Voice input and local transcription

Dictate a message in the Agent composer or ask Pite to transcribe an audio file in your Space. In **Settings → Models**, search for your speech language and download its pack. Speech recognition runs on your device.

### Microphone access for plugins

When a plugin page requests the microphone, you can allow it once or remember your choice for that plugin version in the current Space. Revoke access from the plugin view at any time. Plugins can also transcribe audio locally and stream large files.

### File properties on Windows

Use `/pite:hexis` to work with file properties in Pite.

On Windows, reading legacy NTFS alternate data streams (ADS) leaves them untouched. On the first edit or clear, Lite copies the original properties to extended attributes (EA) and verifies the bytes before removing the stream. If the copies differ, Lite blocks the change and keeps both. Back up files with a tool that preserves both formats before editing. Older versions cannot see EA properties, even after undoing an edit.

## Bug fixes

- Recent keeps previously loaded pages during background refreshes. Retrying **Earlier** picks up where you left off.
- Dragging the sidebar no longer redraws every Feed entry.
- If the Agent panel fails to load, you can retry without losing the rest of the workspace.
