---
"exploreda": patch
---

A chart no longer rebuilds its data when its parent re-renders with an equal config or a new array of the same rows. An inline config literal used to cost about 180 ms per parent render at 50,000 rows; it now costs about 2 ms.
