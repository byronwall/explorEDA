---
"exploreda": patch
---

A standalone `Chart` or `ChartSettings` now calls `onConfigChange` only for a person's edit. A chart that a host button opens no longer reports the defaults it fills in, such as a line chart's series colors, and a host that switches the chart while a control has focus gets no call. A typed value, such as a Bin width, now reaches the host when an outside click or Escape closes the chart's settings popover; before, it was lost and the chart reported no later edit.
