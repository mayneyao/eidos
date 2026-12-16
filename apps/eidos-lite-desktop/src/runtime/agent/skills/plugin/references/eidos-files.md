# Eidos files, attachments and linked output

Read this reference before implementing a Page View that reads `.eidos` records,
uses File-field attachments, or writes linked output. For image generation and
other model operations, also read [model capabilities](models.md).

Use this reference for in-app plugin code that calls
`ctx.capabilities.eidosFiles`. The Eidos CLI skill and `/pite:eidos` chat tools
cover separate interfaces. Generated plugin code cannot invoke CLI commands,
chat tools or raw SQLite.

## Declare only the needed scope

Use `build_plugin` with `kind="page"` and explicit `eidosFiles` permission flags:

```text
build_plugin name="Meme Studio" kind="page" \
  ai=["generateImage"] \
  eidosFiles={"read":true,"write":true,"attachments":true} source=...
```

Request only what the workflow needs:

- `eidosFiles.read` permits structured reads of `.eidos` files in this Space.
- `write` permits createTable, addField, insert, update and delete.
- `attachments` permits reading linked File attachments and, when write is
  granted, storing attachments. `write` and `attachments` require `read`.

This grants no ordinary Space file access, no raw SQLite handle and no access
to private `.eidos` or `.graft` directories. Use `eidosFiles`, not
`workspace.files`. Repeat required flags on full rebuilds.

The user approves the declared scope for this Space and plugin revision during
installation or enablement. Opening the View again does not prompt for that
scope. Disabling or updating the plugin revokes it. Sending reference images
to an external model provider still prompts on every call.

## Discover schema and read rows

Use `ctx.capabilities.eidosFiles`. Call `open` before assuming any table or
field name. It returns `path`, `fileId`, `revision` and tables with their field
IDs, names, types and writable flags. Never hardcode field IDs from the chat
session. Discover them at runtime or offer editable mappings.

```ts
const files = ctx.capabilities.eidosFiles
if (!files) throw Error("Eidos file access unavailable")

// Read the current schema first. Path is Space-relative, for example
// "source.eidos". Let users choose a path or table when it is not known.
const schema = await files.open({ path })
const table = schema.tables.find((item) => item.name === tableName)
if (!table) throw Error("Choose an available table")

// Read up to 100 rows per page, selecting up to 48 fields explicitly.
const page = await files.read({
  path,
  table: table.name,
  fields: ["Name", "Description", "Photo"],
  offset: 0,
  limit: 100,
})
```

A File field value is an array of `{id, name, mimeType, size}` metadata. Rows
return only that metadata, never inline attachment bytes.

## Read attachments

Use thumbnail previews for selection and original bytes for generation:

```ts
const preview = await files.readAttachment({
  path,
  table: table.name,
  rowId: page.rows[0].id,
  field: "Photo",
  index: 0,
  variant: "thumbnail",
})
const img = document.createElement("img")
img.alt = preview.name
img.src = "data:" + preview.mimeType + ";base64," + preview.data
```

`readAttachment` returns `{name, mimeType, size, data, variant}` for local
managed attachments and canonical inline `data:image/...` values stored in the
File field. `thumbnail` supports raster images and may be unavailable for
unsupported files. `original` returns verified bytes up to 16 MiB.
`eidosFiles` never fetches remote `https:` links. Both variants fail with
`UNSUPPORTED_API` for them, so show the filename fallback and keep selection
usable.

For visual selection, show actual thumbnails, descriptions and a visible
selected state. Choose 1–4 rows and build a complete prompt from their values,
the user's scene and any dialogue. Pass selected originals as references when
the workflow generates an image:

```ts
const references = selected.map((row) => ({
  mimeType: row.image.mimeType,
  data: row.image.data,
}))
const generated = await ctx.capabilities.ai.generateImage({
  prompt,
  references,
})
```

`generateImage` returns images only. It never saves a file or table. Read
[model capabilities](models.md) for operation declarations, provider notices,
confirmation behavior and export details.

## Create linked output and write results

Use the latest `fileId` and `revision` returned by open/read/createTable/addField/
insert/update. When a required output table is missing, ask before creating it
or expose an explicit checkbox. Use simple writable field types such as Text,
File, Multi-select and forward Relation. For a Relation, pass the target table
ID from the discovered schema:

```ts
const target = schema.tables.find((item) => item.name === outputTableName)
const current = target
  ? schema
  : await files.createTable({
      path,
      expected: { fileId: schema.fileId, revision: schema.revision },
      name: outputTableName,
      fields: [
        { name: "Prompt", type: "text" },
        { name: "Image", type: "file" },
        {
          name: "Characters",
          type: "relation",
          property: {
            targetTableId: table.id,
            direction: "forward",
            cardinality: "many",
            onDelete: "detach",
          },
        },
      ],
    })
const output = current.tables.find((item) => item.name === outputTableName)
if (!output) throw Error("Output table unavailable")
const characters = output.fields.find((field) => field.name === "Characters")
if (characters && (characters.type !== "relation" || !characters.writable))
  throw Error("Output table needs a writable Relation field")
const latest = characters
  ? current
  : await files.addField({
      path,
      expected: { fileId: current.fileId, revision: current.revision },
      table: outputTableName,
      field: {
        name: "Characters",
        type: "relation",
        property: {
          targetTableId: table.id,
          direction: "forward",
          cardinality: "many",
          onDelete: "detach",
        },
      },
    })

const saved = await files.insert({
  path,
  expected: { fileId: latest.fileId, revision: latest.revision },
  table: outputTableName,
  values: {
    Prompt: prompt,
    Image: [{ name: "meme.png", data: generated.images[0].data }],
    Characters: selected.map((row) => row.id),
  },
})
```

Every write requires the `{fileId, revision}` you just read. A `STALE_REVISION`
error means another edit happened. Reload the schema and rows, preserve the
user's input and retry against the new revision. `insert` and `update` return
the committed `rowId` and new `revision`. `delete` accepts up to 100 row IDs.
Row writes accept at most 48 fields and 4 MiB of encoded values. One File field
accepts up to eight `{name, data}` inputs, with new attachments totaling at most
16 MiB per row. Importing and inserting share the same Space mutation gate, and
failed writes roll back newly imported files.

Persist only after checking the user's intent, the attached result and the
current revision, then reload the output table. Report success only after the
write resolves.

## Limits

Supported schema writes are createTable, addField and row insert/update/delete.
There is no table or field deletion, field update, arbitrary SQL or generic
filesystem access through `eidosFiles`. If a workflow needs those, explain the
limit rather than substituting manual data or embedding private records.
