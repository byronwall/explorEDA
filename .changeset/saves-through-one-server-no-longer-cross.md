---
"exploreda": patch
---

Two saves of one file sent to the server at once no longer both land: the second is refused when the file changed. A save that makes a new file never replaces a file another program made under that name first, and a save another program writes into a file after the server's check is kept.
