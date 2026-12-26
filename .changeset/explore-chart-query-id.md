---
"exploreda": patch
---

A chart that you explore from a notebook block with a query scope now passes that query's ID to `onExploreChart`. A chart panel now calls the latest `onExploreChart`, not the one it first rendered with.
