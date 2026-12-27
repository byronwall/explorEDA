---
"exploreda": patch
---

Two edits to a composition before the file opens again, such as a removed footnote and a new title, change only their own lines in the `.eda` file. Before, the save printed the whole composition again, and comments and hand layout were lost. When a save must print the whole file, charts that a view could not draw keep their place, a color scale keeps its `field=`, and a renamed view keeps the charts it could not draw.
