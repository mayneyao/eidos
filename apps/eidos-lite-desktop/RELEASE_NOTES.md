## What's new

### Meet Pite

Eidos Lite's built-in assistant is now named **Pite**. Built-in skills use the `/pite:` prefix (`/pite:eidos`, `/pite:plugin`, `/pite:skill-creator`, and `/pite:chat`), while existing `/lite:` prompts and saved sessions continue to work without changes.

### Generate and refine images in chat

Choose a **Default image model** and **Default classification model** under **Settings → Models → Default models**. Ask Pite to generate images in chat, supply reference images, or refine the previous generated image. Right-click a generated image to copy it, save it to your Space, or attach it to a table record.

### Inline reference notes and editable sent messages

Referenced files, tables, records, and web links now sit inline inside the composer so you can attach short annotations explaining what to focus on. You can also edit and resend an earlier message directly from the conversation.

### Expanded plugin capabilities and live build progress

Plugin API 3.22 lets approved plugins call your default classification or image-generation model (with separate per-call confirmation whenever reference images are sent), read and write structured `.eidos` files and linked attachments in standalone views, propose skill drafts in side chat, and read per-request cost totals. When Pite writes or updates a plugin in chat, you can watch live code generation and build progress, and inspect a plugin's declared capabilities in Plugin Manager and Plugin Details.

### Live shortcut hints

Live keyboard shortcut hints surface key bindings across workspace tabs, sidebar controls, space activity menus, and the terminal panel.

## Improvements

- **Provider connectivity checks** — Checking a provider in **Settings → Models** now verifies connectivity separately from explicit model test requests.
- **Side chat continuity** — Switching between files and views keeps your side chat active without resetting an ongoing conversation.
- **CSV date import** — Importing a CSV into a new table now recognizes `YYYY-M-D` and `YYYY/M/D` dates and normalizes them to `YYYY-MM-DD`.
- **Grid text editing** — Inline text editors in Grid now expand up to 12 lines for longer titles and match at least the column width on wide columns.
- **Image thumbnails** — Added thumbnail generation for GIF, BMP, and WebP images.
