# Model capabilities

Read this reference before declaring `ai` or implementing image generation,
reference images, classification or result export in a Page View.

Use this reference for in-app plugin code that calls `ctx.capabilities.ai`.
The Eidos CLI skill and chat `generate_image` tool are separate interfaces.

## Declare and respect model operations

Pass only the needed operations in `build_plugin`'s optional `ai` array. This
requires a Page View and Plugin API 3.22. Repeat the array on full rebuilds.
Omit `ai` otherwise.

```text
build_plugin name="Meme Studio" kind="page" \
  ai=["generateImage"] source=...
```

The user approves this plugin revision in this Space at installation or
enablement. Tell them that input goes to their configured providers and that
charges may apply. Show the exact input before sending it, run model calls only
on explicit user action, guard against duplicate clicks and handle missing
`ctx.capabilities.ai`, permission denial and model errors.

## Image generation

`ai=["generateImage"]` enables:

```ts
const generated = await ctx.capabilities.ai.generateImage({
  prompt,
  references,
})
```

- `prompt` must be nonblank and at most 16000 characters.
- `references` is optional and accepts up to 4 images as `{mimeType, data}`
  base64 pairs using PNG, JPEG, WebP or GIF. Their combined decoded size is at
  most 16 MiB.
- Sending reference images to the external model prompts for confirmation on
  every call. Plain text-to-image uses the approved grant without another
  prompt.
- The result contains `images`. Display each with `"data:" + image.mimeType +
";base64," + image.data` and keep the exact prompt visible alongside it.
- Generation returns images only. It never writes a file or table.

When the workflow also reads `.eidos` attachments or saves generated images and
metadata, read [Eidos files and attachments](eidos-files.md) and declare only
the required `eidosFiles` flags. Persist generated output through `eidosFiles`
when the user asked to save it.

For user-directed export, use optional
`ctx.capabilities.ui.exportFile({name, mimeType, data})` with a base filename
and decoded `Uint8Array` up to 16 MiB.

## Classification

`ai=["classify"]` enables:

```ts
const { answers } = await ctx.capabilities.ai.classify({
  state,
  questions: {
    tone: {
      type: "choice",
      instructions: "Choose a tone",
      criteria: { warm: "Friendly", cool: "Formal" },
    },
  },
})
```

`state` is a JSON object and every question must have a name. Check
`answers.tone.type` before reading a `choice`. This operation does not provide
free-form text generation.

## Boundaries

Chat tools such as `eidos_query`, `eidos_mutate` and `generate_image` are
separate from plugin capabilities. Never call them inside plugin source or
treat a chat tool result as live data. Never snapshot private rows into plugin
source. A successful delivery needs a compiled artifact.
