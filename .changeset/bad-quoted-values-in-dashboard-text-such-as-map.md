---
"exploreda": patch
---

Bad quoted values in dashboard text, such as `map=West:"#34"x` or `sum("Revenue"x)`, now show a problem on their line instead of crashing `exploreda-dsl check` and the MCP tools. PNG and SVG export now keeps data-URI fonts whole and skips a font with an unreadable `url()`.
