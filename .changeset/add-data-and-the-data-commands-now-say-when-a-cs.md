---
"exploreda": patch
---

`add_data` and the `--data` commands now say when a CSV row had more values than the header names, or when a header was renamed. `add_data` returns the message in `notes`; the commands print it to stderr.
