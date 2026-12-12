---
"exploreda": patch
---

The Schema diagram and a source's "used by" follow each append step: an appended field counts as used only through steps after the append, including an aggregate over it, and an append after a query's output no longer counts as a read.
