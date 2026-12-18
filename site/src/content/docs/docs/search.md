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

**Aa** (Match Case) matches words as cased.

## Operators

Operators narrow a search. They work with words or alone: `path:Projects task-todo:` lists every open task's note in Projects. Put `-` in front to leave notes out.

| You type                       | It finds notes                                         |
| ------------------------------ | ------------------------------------------------------ |
| `path:Projects/Work`           | In that folder, or a folder whose path contains it     |
| `file:plan`                    | With `plan` in the title                               |
| `tag:garden`                   | Tagged `#garden`, or a tag nested under it             |
| `line:(seed order)`            | With both words in one paragraph or list item          |
| `section:(seed order)`         | With both words under one heading                      |
| `task:review`                  | With a task that says `review`                         |
| `task-todo:` or `task-done:`   | With an open task, or a done one (add words to narrow) |
| `[status]` or `[status:draft]` | With that property, or that value                      |
| `/\d{4}-\d{2}/`                | Whose text matches the regular expression              |

**Save Search…** keeps the search and its filters in [Quick Access](/docs/organise/#quick-access) under a name; leave the name empty to use the search. Choose it again to remove it. With nothing typed, Search lists the saved searches.

## Semantic search

On the Mac, search also finds notes by meaning: `holiday plans` can find a note about a trip to Lisbon. It runs a model downloaded once (about 219 MB) from Hugging Face; your notes never leave the Mac. Turn it off in **Settings → Semantic Search**.
