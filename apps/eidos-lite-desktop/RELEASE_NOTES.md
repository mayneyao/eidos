## What's new

### Translate a paragraph in the sidebar browser

Turn on **Local translation** in **Settings → Experimental**, choose the source and target languages, and download the language pack. Hover over a paragraph and tap `Option` on Mac or `Alt` to see the translation alongside the original. Tap again to hide it. Translation runs on your device.

### Reuse a browser login

Open a site in the sidebar browser, choose **Browser login & cookies**, then select a supported browser profile on your device. Selecting a profile immediately imports cookies for the current site. You can also sign in directly in Lite. Your session stays in the current Space.

## Improvements

- Select and multi-select lists render only the options near the visible area, so opening and scrolling lists with thousands of options is smoother.
- When Agent creates or updates records in a regular table, new select and multi-select values automatically become options with assigned colors.
- Lite now uses the Rust engine for all `.eidos` files. You no longer need to choose an engine in Experimental settings.
- In the Agent composer, `@` references align with surrounding text and use color alone for emphasis. Chat titles and the new chat button use a lighter weight.
- File titles show the filename first. On Windows, the search box now sits at the top of the Settings sidebar.
- With your permission, plugins can use Plugin API 3.25 to check language pack status and translate text on your device using downloaded packs.

## Bug fixes

- Converting a multi-select field to text preserves multiple choices. Converting it back restores the choices as separate tags.
- The field editor now shows the new type and its settings immediately after you change the field type.
- Opening a record or view settings in Calendar no longer refreshes the calendar.
- Wide Markdown tables no longer stretch the entire document. When the columns don’t fit, scroll horizontally within the table.
