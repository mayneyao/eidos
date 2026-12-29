---
name: hexis
description: Read and patch native file metadata (tags, rating, status) on Space files using Hexis.
disable-model-invocation: true
---

# Hexis in a Space

Hexis stores file metadata natively on ordinary files (extended attributes on macOS and Linux, NTFS extended attributes on Windows) in the fixed `space.eidos.meta` namespace, without changing file contents. The writable fields are declared by the Space's existing `.eidos/files.eidos` catalog schema; there is no namespace, SQL, shell, or schema-editing argument in Pite.

On Windows, Lite migrates legacy properties on the first edit or clear. If a conflict blocks the edit, report it and stop. Never remove the legacy stream or run a migration command yourself.

## Tools first

Use the native tools when they are available in this turn. Discover the schema first:

- `hexis_query({})` — no path: returns only `{configured, fields}` for this Space.
- `hexis_query({path})` — returns `{configured, fields, path, values}` for one existing ordinary file.
- `hexis_mutate({path, set?, remove?})` — patch properties (`set` merges typed JSON values; `remove` deletes keys) and returns the latest properties.

Each field is `{name, key, type, writable, options?, max?, nullable?}`. Always write using `key` (the storage key), never the display `name`. Only `writable: true` fields may be set, and only with values matching their `type`, exact `options` names (for select/multi-select), `max` (e.g. a rating ceiling), or `null` when `nullable`. Schema-only queries (`{}`) do not authorize writes; only a query with the concrete `path` does, for that path in the same turn. When `configured: false` (`fields: []`) or the host offers no schema method, files can still be read individually but nothing may be written — never invent fields, create a schema or table implicitly, or guess keys; adding fields is done by the user in Lite, not by any tool here.

Availability follows Space access: read exposes only `hexis_query`; write/full expose both; none exposes neither. The host re-checks permissions and rejects writes on read-only Spaces. If a tool is missing, unsupported by the host, or denied, say so plainly and stop — do not fall back to shell, SQLite, the standalone `hexis` CLI, or any other bypass, and do not claim a change was made.

Always `hexis_query` the target first in the same turn before mutating, retain its before-values, then verify with the values returned by `hexis_mutate` (re-query if anything is unclear). Use only visible Space-relative paths to existing ordinary files: not directories, `.eidos` files, `.eidos/`/`.graft` internals, or other hidden paths. Content edits belong to the host's edit/write/eidos tools, never to metadata tools.

```text
hexis_query({})
hexis_query({path: "notes/a.md"})
hexis_mutate({path: "notes/a.md", set: {"review-status": "Active", rating: 5, tags: ["review"]}})
hexis_mutate({path: "notes/a.md", remove: ["draft-label"]})
```

Pass typed JSON values matching the field type, not strings masquerading as numbers: `rating: 5`, `archived: false`, `tags: ["review", "draft"]`. A key belongs in exactly one of `set` or `remove` per call. Writes take effect immediately; `remove` deletes the key, and there is no whole-namespace clear. If the schema or host rejects a key or value, report it and stop instead of inventing an alternative field or value.

## Many files

There is no folder, SQL, or batch metadata operation. List candidates with the listing tools exposed this turn — desktop Lite: `ls`/`find`; headless Pite: `space_ls`/`space_find` — then `hexis_query` each file individually and decide per file; for a multi-file update, confirm the matched list with the user before mutating each one, and report any file that fails (legal plain files only). Call only tool names actually present in this turn: the desktop content tools are `read`/`ls`/`find`/`grep` and `edit`/`write`/`organize`, the headless ones carry the `space_` prefix, and neither set's names may be substituted for the other's.

## Boundaries

- Structured `.eidos` table data: use `/pite:eidos` only. Never inspect or unpack `.eidos` files, Lite's internal file-metadata catalog, or `.graft` internals with any tool here.
- Never use metadata tools to bypass Space permissions, approvals, revision checks, read-only mode, or Lite Spark licensing; if the host requires Spark and it is absent, explain that and stop.
- If values look corrupt or a write is rejected, stop, report the exact path and error, and ask the user — do not retry unchanged or overwrite blindly.
