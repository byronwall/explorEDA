---
"exploreda": patch
---

A project folder reads CSV files as file import does: each column's type comes from all its values, so codes keep their leading zeros and declared text stays text. A repeated header gets its own column, with a warning. A number links to the same number written as text. Filters still find TRUE, a code such as 007 by its number, and whole numbers too long for JavaScript, and a quoted value in `summarize` matches text exactly.
