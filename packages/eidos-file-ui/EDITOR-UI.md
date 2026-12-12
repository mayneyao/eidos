# Editor menus and settings

Use this guide for the shared desktop editor in Lite, Web and Serve. Keep touch
sheets and native apps on their platform metrics. Implement shared behavior in
this package. Use the host's resolved semantic colors, including in portals.

## Desktop scale

| Role               | Type and geometry at 100%                                 | Interaction                                               |
| ------------------ | --------------------------------------------------------- | --------------------------------------------------------- |
| Command            | 14/20, 16px icon, 8px gap, minimum 28px row               | Full row activates one action                             |
| Setting            | 13/18, minimum 28px row, 8px between label and value      | Align labels left and values right                        |
| Hint or counter    | 12px, muted foreground                                    | Supplement the label without displacing it                |
| View menu          | 220px wide, 4px inset, 8px outside radius, 5px row radius | One active item                                           |
| View or field page | 288px wide, clamp to viewport                             | Back in the same anchored surface                         |
| Switch             | 36 × 20px track, 16px thumb                               | Keep track and thumb independent of the row's flex sizing |
| Query              | Sort 360px, filter up to 560px                            | Align repeated rules in columns and keep actions together |

Use the editor custom properties in [styles.css](src/styles.css) for type,
minimum height, hover and separators. Keep the shared floating surface shadow.
Use one container and a hairline between semantic groups. Do not add a border
around each setting. Preserve visible keyboard focus. Use a subtle neutral
hover and reserve selection color for persistent state.

Use `hover:bg-editor-hover` for neutral targets, including ghost buttons,
tabs, fields and menu rows. Use `var(--editor-hover)` in CSS and resolve the
same property for Canvas headers. Each editor and portal root uses the host's
`--surface-hover` with `--muted` as the standalone fallback. Keep the surface
opaque so nested controls do not build up extra tint. Match
keyboard navigation to pointer hover and keep the focus ring visible.
Keep selected values, colored labels, primary actions and destructive controls
distinct. Check computed hover colors in both themes, including portal menus.

## Lite overlays

The shared metrics are available on the document root so a portal outside
the file editor uses the same scale. Mark Lite command lists with
`data-lite-menu` and use the [Lite navigation helpers](../../apps/eidos-lite-desktop/src/renderer/menu-navigation.ts).
Keep placement, dismissal and focus restoration with the trigger. Keep long
lists scrollable and place submenus within the viewport. Arrow keys move
between enabled items in the current menu. Escape closes one level.

Use the same popover colors, divider and shadow for search results, pickers,
dialogs and task notices. Allow extra height for paths, previews and secondary
text. Preserve focus in search inputs during pointer movement. Keep the
current value distinct from the temporary search highlight.

## Composition

- A command menu contains verbs. For configuration, replace its contents in
  place. Use [SettingsBack and SettingsInfo](src/ui/settings.tsx) for navigation
  and optional descriptions. Keep essential errors and consequences visible.
- Give each value a precise target. A choice takes its intrinsic width, including
  icon and chevron. A text input can grow into available space. Align numbers
  right. Allow long labels to wrap, preserve the arrow and truncate only when
  space runs out. Never size every button in a row with a wildcard rule.
- In sort and filter rules, reuse field icons in the choice and its list. Keep
  editable operands recognizable as inputs. Place Add and Clear on one line
  when space permits. Keep the touch sheet's Reset action accessible.
- Keep drag handles visible and keyboard operable. Keep creation above a long
  options list. Scroll the list locally and distinguish destructive actions.
- Use the same focus target for pointer and keyboard menu navigation. Moving
  the mouse followed by an arrow key must leave just one active item.
- Keep incomplete edits local. Apply complete configuration changes immediately,
  retain focus, selection and scroll, and reconcile only the latest applicable
  save. Avoid disabling a whole panel, remounting it or replaying drag motion
  when a save resolves.

## Component behavior

- **Tables** share one 288px popover above the target tab for rename and
  settings. Use [SettingsRow](src/ui/settings.tsx) for paired labels and
  controls. Focus the first value on open. Return focus to the tab after
  Escape, Cancel or a successful save. An outside click keeps its own focus.
  Leave the grid visible. Reserve a modal confirmation for deletion.
- **Views** show the selected layout with a persistent mark. Keep workbar
  actions aligned as labels collapse. Preserve grid geometry and the card
  measurement rules when changing surrounding controls.
- **Fields** keep search, visibility and creation reachable while the list
  scrolls. Keep the field type icon beside the name. Separate drag, visibility
  and configuration targets. Use the same property page from columns, field
  lists and records. Put name and type first, then type-specific controls,
  then the separate delete action. Only show Back if there is a parent page.
  Keep manual names when returning to the type picker. Give formulas extra
  width for the expression and preview.
- **Records** open for reading. Mounting a property or revealing hidden fields
  must not focus an input, commit another field or discard its draft. Focus
  the input when a user explicitly opens an editor.
- **Cells** reuse the grid editor surface for choices, dates, relations and
  attachments. Use a neutral highlight for navigation. Show the saved choice
  with a check or chip so it remains visible as focus moves. Use the same
  text, numeric, URL and star controls for a cell, bulk selection and expanded
  record. Anchor cell editors to the cell and edit record values in place.
  Preserve Shift+Enter for a new line, Escape for cancellation and IME input.
  The host owns focus restoration and navigation after a commit.
- **Command menus** share [pointer and key handling](src/ui/menu-navigation.ts)
  on custom popovers. Let Radix manage its own menus. Keep drag handles out
  of arrow navigation. Leave room for translated labels and shortcuts before
  truncating, clamp to the viewport and scroll long lists locally.

## Acceptance

1. Capture before and after with the same data, theme, locale, pointer and focus.
   Verify light and dark, Chinese and English, narrow widths and long labels.
2. Inspect computed sizes and hit areas. Check that text is visible, intrinsic
   choices stay compact, and switches retain their geometry in both states.
3. Exercise mouse → arrows → Enter, Back, Escape, keyboard reorder, tooltip
   focus, invalid drafts and a delayed or failed save. Inspect the transition
   itself for flicker or rollback. DOM assertions alone cannot establish this.
4. Run the affected package tests and type checks. Rebuild the committed Serve
   bundle. State which hosts were actually exercised.
