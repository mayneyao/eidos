## What's new

This update makes it easier to bring in data from another spreadsheet, edit records in batches and arrange them differently in each view. We've also redesigned field and view settings, refined editing in cells, expanded records and the Formula editor, and improved menus, themes, search and version history.

### Preview new columns before pasting

Copy a range from another spreadsheet, select the starting cell in Grid and paste. Extra rows are added automatically. If the range needs new columns, a preview shows them in green alongside existing columns. Check the names, types and sample values before you confirm.

[![Two new columns appear in green beside Team.](https://media.eidos.space/releases/lite/0.43.0/paste-preview/14def357d68f8280e94fe6bac5b94932f2223f0af3d8e262572c697168a6a564/screenshot.webp)](https://media.eidos.space/releases/lite/0.43.0/paste-preview/14def357d68f8280e94fe6bac5b94932f2223f0af3d8e262572c697168a6a564/screenshot.webp)

### Edit multiple records at once

Check several rows in Grid and choose a field from the toolbar above the view tabs. You can mark several tasks as done or give them all the same due date in one step.

You can also drag to select a range of cells and right-click inside it to edit the records it covers.

[![Select three Grid rows and set their status to Done.](https://media.eidos.space/releases/lite/0.43.0/bulk-edit/ee51caf75fa84d8f2f42116d62530dcafcd1f8d8b7becd650f99a9a7bff84f4b/poster.webp)](https://media.eidos.space/releases/lite/0.43.0/bulk-edit/ee51caf75fa84d8f2f42116d62530dcafcd1f8d8b7becd650f99a9a7bff84f4b/demo.mp4)\
[Watch the demo](https://media.eidos.space/releases/lite/0.43.0/bulk-edit/ee51caf75fa84d8f2f42116d62530dcafcd1f8d8b7becd650f99a9a7bff84f4b/demo.mp4)

### Arrange records independently in each view

Keep a different record order in each view of the same table. Clear the sort rules in the current view to arrange records by hand. Each view remembers its order when you reopen the file.

- **Grid** lets you drag several rows together, even if they aren't adjacent. You can also insert a record above or below a specific row.
- **Gallery** lets you drag a selection box around several cards and move them together. Other cards stay in place while an insertion line marks the destination. The cards stay selected after you drop them.
- **Kanban** lets you move several cards to a specific position in another group. One undo restores their original groups and positions. The board keeps your scroll position after you move or delete cards.

> **Compatibility note** — Once you save a manual order, only clients that support this feature can open the file. If you use the file on multiple devices, check that all your clients support manual ordering first.

[![Select two Gallery cards and drag them to the insertion line in the first row.](https://media.eidos.space/releases/lite/0.43.0/gallery-order/f13f3377512581fd9e035f6fdd472f70c74b088955575c8999dbdf51226149de/poster.webp)](https://media.eidos.space/releases/lite/0.43.0/gallery-order/f13f3377512581fd9e035f6fdd472f70c74b088955575c8999dbdf51226149de/demo.mp4)\
[Watch the demo](https://media.eidos.space/releases/lite/0.43.0/gallery-order/f13f3377512581fd9e035f6fdd472f70c74b088955575c8999dbdf51226149de/demo.mp4)

## Improvements

- Drag sort rules to change their priority.
- Drag Select and Multi-select options to reorder them, rename them directly or change their colors independently.
- LAN pairing invitations now include eligible addresses on custom IPv4 subnets. Your phone must be able to reach the computer and run a mobile version that supports the subnet.

## Bug fixes

- Files now open even if a Select field refers to a default option that no longer exists. New records leave that field empty.
- With text wrapping enabled, Grid now wraps long Chinese text and words without spaces to the column width while keeping the selected row height.
- If the last table you visited was deleted, reopening the file or going back in history now opens a remaining table.
