---
"exploreda": patch
---

A save from the project app no longer replaces a read-only file, or a link with a file of its own. It saves into the file that the link names, and refuses, with the reason, when that file is read-only or outside the project folder.
