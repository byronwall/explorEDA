---
"exploreda": minor
---

An edit another program saves while a file is renamed or deleted is kept. In the file adapters, `write` and `remove` now both take the version of the text you read (`textVersion`), and refuse to replace or remove anything else.
