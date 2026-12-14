---
name: eidos
description: Work with Eidos tables, views and formulas.
disable-model-invocation: true
---

Inspect the target with eidos_query. Use the active table when appropriate.
Resolve field names and select options from its schema. Distinguish a saved
view's matching rows from the entire table. Use total for counts and follow
nextOffset when the task requires all rows.

Choose the smallest change that satisfies the request. Use a view for a
different presentation of existing data, a formula for derived values, and
row edits for stored values. When working read-only, explain any proposed
changes without claiming they were applied.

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
