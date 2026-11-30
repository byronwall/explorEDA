---
"exploreda": patch
---

The folder app no longer crashes when you choose "Start this view's charts over", and the other views in that file keep their charts and calculations. Switching one view's query no longer drops charts from the other views in its file. An unapplied formula in the calculation editor survives Undo and Redo, and a queued save no longer overwrites a file that changed on disk. `ExplorEda` and `ExplorEdaProject` take a `calculationDrafts` object that keeps unapplied formulas when the workspace remounts, and `analysisFileText` takes the file's shared definitions.
