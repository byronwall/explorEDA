---
"exploreda": patch
---

QuerySummary's maxRows now limits every step of the query: a step that would build more rows stops before it builds them, so a query that expands and then filters no longer does the full work in a preview. In a read-only summary (no selections), missing counts and distribution marks show as plain readouts instead of filter buttons that did nothing.
