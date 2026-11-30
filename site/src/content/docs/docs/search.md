---
title: Search
description: Find notes by their words, and on the Mac by their meaning, with filters for notebook, folder, tag and date.
---

**Search Notes…** (⌘⇧F) searches every notebook, offline. **Notebook** narrows it to one.

## Search by words

| You type        | It finds                         |
| --------------- | -------------------------------- |
| `garden plan`   | Notes with both words            |
| `"garden plan"` | Notes with that phrase           |
| `gard*`         | Words that start with `gard`     |
| `-draft`        | Notes without `draft`            |
| `title:garden`  | Notes with `garden` in the title |

## Semantic search

On the Mac, search also finds notes by meaning: `holiday plans` can find a note about a trip to Lisbon. It runs a model downloaded once (about 219 MB) from Hugging Face; your notes never leave the Mac. Turn it off in **Settings → Semantic Search**.
