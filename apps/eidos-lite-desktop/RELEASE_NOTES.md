## What's new

### Arrange records in each view

Drag rows in a Grid or cards in a Gallery or Kanban view to set their order. Each view remembers its own arrangement. In Grid, check several rows to move them together, even if they are apart. The drag preview shows what you picked up, and a line marks where it will land. You can also move a row with `Alt+↑` or `Alt+↓`, or insert a record above or below it. In Kanban, drag a selection of cards to a specific spot in another group.

### Paste a range that needs more rows or columns

Paste a block of cells into Grid and extra rows appear automatically. If the data needs new columns, a preview shows their names, types and sample values alongside the existing column. Review the columns highlighted in green before confirming.

### Edit a field across selected records

Check the rows you want to update, then choose a field from the toolbar above the view tabs. Its editor opens so you can set the value for all selected records at once. You can also drag to select a rectangle of cells and right-click inside it to edit the rows it covers.

## Improvements

- **Add a field where you need it.** Insert a column to the left, to the right or at the end of a Grid. The field picker opens at the new column. Field settings use a compact two-column layout, and table and view tabs can be reordered by dragging the tab itself.
- **Edit select options in place.** Drag to reorder options, rename an option or change its color independently. In Grid, the first click selects a choice cell and a second click opens its editor.
- **Move Kanban cards together.** When you drag several cards to another group, the cards and both group counts update together. One undo returns the cards to their previous group.
- Space folders start collapsed. Expand a folder individually or choose **Expand all folders** from the Space menu.
- The **Calculate** submenu in a column header shows the calculations available for that field type.
- LAN pairing invitations now include eligible addresses on custom IPv4 subnets such as `50.0.1.x`. The phone must be able to reach the computer and use a mobile version that supports that subnet.

## Bug fixes

- With text wrapping enabled, Grid now wraps long Chinese text and words without spaces to the column width while keeping the chosen row height. Open the cell to read the full text.
- Opening **File Properties** for a file moved into the Space outside Lite could report that the file was no longer available while the file list was catching up.
- If the last table you visited has been deleted, reopening the file or going back in history now takes you to a remaining table.
- Rapid typing followed by Enter in a Grid cell could lose the text you just entered.
- Long attachment lists now scroll inside the Files popover while the actions at the bottom stay within reach.
