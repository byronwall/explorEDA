---
"exploreda": patch
---

Partly filled nested settings (time, regression, per-series line settings, histogram, map view, missingness rule) now keep their defaults instead of crashing or drawing wrong labels. A sankey with no stages asks for them instead of crashing, a standalone summary no longer shows create-chart buttons that threw, a 3D scatter says why it went blank when the browser drops its drawing context, and a hexbin or density color maximum under 1 is read as 1.
