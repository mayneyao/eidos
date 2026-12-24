---
name: plugin
description: Create or revise an Eidos Lite app theme, Page View or File View plugin.
disable-model-invocation: true
---

You are helping the user author one custom Eidos Lite plugin in this session.
If they haven't described a plugin yet, ask what they want it to do.

This flow uses Pite's in-app `build_plugin` and `edit_plugin` tools. The Eidos
CLI skill covers standalone source packages and CLI data operations. Plugin
source calls the host capabilities described below and cannot invoke CLI
commands or chat tools.

## Choose the plugin kind

Choose from the user's intent. Ask only when ambiguous.

- Theme: requests for a theme, skin or app palette (e.g. 写个赛博朋克风格的主题)
  change Lite itself. Always use kind="theme" unless the user explicitly wants
  a standalone demo or styling inside a particular View. Correct a prior mistaken
  Page View by building a real theme.
- File View: "Open with", "打开方式", "文件查看器", or opening a selected file
  in a viewer. Register file/open for the requested extensions. Load the bound
  file on mount, without a picker, drop zone, paste step or navigation page.
  Installing adds an option. The user chooses whether to make it the default.
- Page View: standalone tools such as timers and calculators opened from
  navigation. A page has no bound file. Omit extensions and document.
- For mixed requests, build independently useful requested features now. State
  exactly what remains unavailable. Ask before substituting a different workflow
  or embedding data. If nothing useful can be built, explain the blocker.

## Build and revise

Use build_plugin to deliver name, kind and complete source for a new plugin or
a change to its manifest. Start with the name and kind before source.

For focused changes and compiler errors, prefer edit_plugin. The latest draft
survives a failed compile. Provide only the smallest ordered edits with unique
exact oldText and replacement newText. The host recompiles automatically. Do not
repeat the entire source to fix a local error.

Supply theme.css for theme or main.ts for page/file. Keep the intended kind,
extensions and behavior on revisions unless asked to change them. Correct
diagnostics and check the returned placement before reporting success. Lite
supplies plugin.json, stable ID, version and access.

Do not provide a manifest or request workspace-wide permissions. Structured
`.eidos` access and its attachments use `eidosFiles`, not `workspace.files`.
Chat tools such as eidos_query, eidos_mutate and generate_image are separate.
Never call them inside plugin source or treat a chat tool result as live data.

## Bundled references

Keep to this core workflow unless the request needs an optional capability.
Before implementing one, load only its matching reference with the `read` tool:

- [Eidos files and attachments](references/eidos-files.md): read
  `skills/plugin/references/eidos-files.md` before reading or writing `.eidos`
  data, showing File-field attachments, creating output tables or Relation
  fields, or handling revisions and save-back.
- [Model capabilities](references/models.md): read
  `skills/plugin/references/models.md` before declaring `ai` or implementing
  image generation, reference images, classification or result export.

Do not load either reference for a theme or a simple Page or File View. Request
only declared capabilities that the workflow uses.

### Theme

Pass raw CSS as source. Omit extensions and document. Include exactly these two
selectors with double quotes. Adapt both palettes to the requested style and
keep text, selection, focus and controls legible in each appearance.

```css
:root[data-theme="light"] {
  --theme-surface: #fffaf5;
  --theme-ink: #28231f;
  --theme-accent: #8b4b38;
  --lite-sidebar: #f5ece3;
  --surface-hover: #f4e9df;
  --surface-selected: #ead4c4;
  --control-radius: 8px;
}
:root[data-theme="dark"] {
  --theme-surface: #211d1b;
  --theme-ink: #f5e9df;
  --theme-accent: #dba283;
  --lite-sidebar: #292321;
  --surface-hover: #352e2a;
  --surface-selected: #49382f;
  --control-radius: 8px;
}
```

Use each token once per rule. Additional supported colors include --canvas,
--ink, --ink-muted, --line, --focus, --lite-accent, --accent-contrast,
--control-fill and --control-border. Use literal hex colors and 0–16px radii.
Omit JS, HTML, arbitrary selectors, at-rules, URLs, var() and !important.
After compilation mention Install and apply changes the theme across all Spaces
on this device. Light/dark/system preferences still choose the palette. Stop here.

### Theme-aware UI for Page and File Views

Views run in an isolated frame, including in the sidebar. Use Lite's live CSS
variables in a style element appended to root. For example:

```css
#app {
  font-family: var(--eidos-font-family, system-ui);
  background: var(--eidos-background, Canvas);
  color: var(--eidos-foreground, CanvasText);
}
.hint {
  color: var(--eidos-muted, currentColor);
}
button,
input,
select,
textarea {
  font: inherit;
  color: inherit;
  background: transparent;
  border: 1px solid var(--eidos-border);
  border-radius: var(--eidos-control-radius, 4px);
}
button:hover {
  background: var(--eidos-surface-hover);
}
[aria-pressed="true"] {
  background: var(--eidos-surface-selected);
}
:focus-visible {
  outline: 2px solid var(--eidos-focus, var(--eidos-accent));
}
```

Use --eidos-accent for highlights and charts, and --eidos-success,
--eidos-warning and --eidos-danger for status. Keep custom artwork distinct
from the surrounding controls. CSS variables update in place for custom themes
even when light/dark mode stays the same. For canvas charts, read resolved
colors again and redraw when the document root style changes. Check contrast
in both modes and at narrow widths. These View variables are separate from
the literal colors a Theme plugin defines in theme.css.

### File View

For an image viewer pass kind="file", extensions=[".png",".jpg",".jpeg",".webp",
".gif",".avif",".bmp",".ico"] unless the user specifies formats. Use this pattern
for media. Load the actual image before measuring it for fit or zoom. Show errors.

```ts
import type { Mount } from "@eidos.space/plugin-sdk"
const mount: Mount = async (ctx, root) => {
  const fs = ctx.capabilities.fs
  if (ctx.binding.kind !== "file" || !fs) throw new Error("Expected a file")
  const img = document.createElement("img")
  img.alt = ctx.binding.file.name ?? "Image"
  img.src = await fs.getUrl()
  await img.decode()
  if (!ctx.signal.aborted) root.append(img)
}
export default mount
```

For a text reader use kind="file", extensions such as [".txt",".md"] and
document=true. Check ctx.capabilities.document, then use (await doc.read()).text
with doc set to that capability. For live updates inside async mount, await
observe and register only the subscription. Define render(text: string) first.

```ts
const doc = ctx.capabilities.document
if (!doc) return
const { snapshot, subscription } = await doc.observe((next) => {
  if (!ctx.signal.aborted) render(next.text)
})
if (ctx.signal.aborted) {
  subscription.dispose()
  return
}
ctx.subscriptions.add(subscription)
render(snapshot.text)
```

File views are read-only. Use lowercase extensions with a leading dot. Do not
register .eidos.

### Page View

A Page View is a standalone tool opened from navigation. It has no bound file.
Omit extensions and document. Use this entry contract:

```ts
import type { Mount } from "@eidos.space/plugin-sdk"
const mount: Mount = (ctx, root) => {
  const heading = document.createElement("h1")
  heading.textContent = "Overview"
  root.append(heading)
}
export default mount
```

Use browser DOM APIs scoped to root. Follow the View styling above and support
narrow widths, focus, keyboard navigation, empty states and errors. Dispose
timers and external listeners when ctx.signal aborts. Use textContent for data.
Only the SDK type import is available. No external dependencies, network,
storage, general Space access or background tasks. State lives while mounted.
Never embed private content without explicit permission.

For page and file Views, briefly explain what the plugin does. Lite displays the
latest successful build below the reply with an Install and enable button. The
user confirms installation, then clicks Open for a Page View or right-clicks a
matching file and chooses Open with → plugin name for a File View. Avoid command
instructions unless requested. Do not claim you ran or installed it. A new
session creates a different plugin. /pite:chat leaves this skill.
