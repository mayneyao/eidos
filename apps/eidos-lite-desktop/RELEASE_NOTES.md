## Improvements

- Import cookies for the current site in the sidebar browser’s login menu by pasting Cookie-Editor JSON or Netscape `cookies.txt`.
- On macOS, clicking a permission-restricted installed browser in the login menu now opens System Settings → Privacy & Security → Full Disk Access directly, and uninstalled browser leftovers are no longer listed.

## Bug fixes

- Fixed an issue where pressing `Cmd+K` (`Ctrl+K` on Windows/Linux) on the Release Notes or Mobile Guide page opened an invisible command palette that froze the page and prevented closing it.
- On Windows, browsers protected by App-Bound Encryption are now detected upfront instead of showing unimportable profiles, guiding you to paste exported cookies or sign in directly in Lite.
- Upgraded the bundled Graft SDK to `0.3.45` to isolate SQLite page caches across CLI versions (fixing false dirty-worktree merge rejections on databases 2 MiB and larger) and prevent transient SQLite lock errors from leaving a file stuck as modified after saving a version.
