---
"exploreda": patch
---

Saves no longer write over a file another program changed: each write names the text it replaces, and the file adapters and the server refuse it with a conflict when the file holds other text. Saved analyses now reopen with every view's charts and calculations, including views on a second query, a query that returns no rows, and a view with only its own charts.
