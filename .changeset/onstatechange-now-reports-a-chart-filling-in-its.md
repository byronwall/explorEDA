---
"exploreda": patch
---

`onStateChange` now reports a chart filling in its own default, such as a line chart's series colors, with `cause: "layout"`, so a host can leave it out of undo history.
