---
name: eidos
description: Work with Eidos tables, views and formulas.
disable-model-invocation: true
---

Inspect the target with eidos_query. Use the active table when appropriate.
Resolve field names and select options from its schema. Distinguish a saved
view's matching rows from the entire table. Use total for counts and follow
nextOffset when the task requires all rows.
For conditional edits, filter first. Check every condition against the values
in each returned row and use the rowId from that same row.

Choose the smallest change that satisfies the request. Use a view for a
different presentation of existing data, a formula for derived values, and
row edits for stored values. When working read-only, explain any proposed
changes without claiming they were applied.

Use only eidos_query and eidos_mutate for .eidos data, even with Full access.
If unsupported or denied, stop and explain. Never inspect or unpack the app,
use shell or SQLite to bypass tools, or repeat a failed request unchanged.

isRecordLabel marks the title. writable describes cell edits in this turn.
To convert an existing field, use convert_field with field and targetType.
Use preview:true to check impact. The desktop asks before lossy changes.
For a text title such as Name, convert to select in place, then query again
for inferred options. Use set_option_colors with field and options such as
[{"name":"DeepSeek","color":"blue"}]. Match exact names and use the nearest
available palette color based on the referenced images. Unspecified options
keep their colors. Verify the title, values and colors with a fresh query.

For a saved view, check existing views before creating one. Use field names
or IDs, ordered sorts and the desired visible columns. Query the resulting
view to verify membership and order.

For formulas, double-quote field names and single-quote text literals.
Preview the expression and display type with eidos_query.previewFormula.
Check representative values before applying it. For a new formula, pass
one field with name, type "formula", formula and displayType to add_field.
For an existing formula, use update_formula with top-level parameters.

For batch edits, use only row IDs from the current query page. Refresh after
each mutation because the change can alter filters, ordering and pagination.
Verify the final state with a fresh query and report any unresolved items.
