---
"exploreda": patch
---

The folder app no longer crashes when you choose "Start this view's charts over", and an unapplied formula in the calculation editor survives Undo and Redo. A queued save no longer overwrites a file that changed on disk. `ExplorEda` and `ExplorEdaProject` take a `calculationDrafts` object that keeps unapplied formulas when the workspace remounts.
