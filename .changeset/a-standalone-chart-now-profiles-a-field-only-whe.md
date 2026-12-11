---
"exploreda": patch
---

A standalone chart now profiles a field only when something reads it, so a 200,000-row bar with 15 columns no longer profiles the 14 it never draws and mounts several times faster. The workspace profiles each field once, not twice, when rows load. With the `fields` prop, a chart keeps every field its settings read, such as a metric card's `trendField`, a grouped summary's measure, local filters, facets, and note keys.
