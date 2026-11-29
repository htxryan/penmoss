---
title: Search
description: Find notes by their words, and on the Mac by their meaning, with filters for notebook, folder, tag and date.
---

**Search Notes…** (⌘⇧F) searches every notebook, on your device and offline; ⌘↩ opens a result in a [new tab](/docs/install/mac/#tabs). To jump to a note by its title, use **Quick Open Note…** (⌘P).

## Search by words

Type words to find notes with all of them. A word matches inside a longer one: `moss` finds Penmoss.

| You type        | It finds                                                    |
| --------------- | ----------------------------------------------------------- |
| `garden plan`   | Notes with both words                                       |
| `"garden plan"` | Notes with that phrase                                      |
| `gard*`         | Words that start with `gard`                                |
| `-draft`        | Notes without `draft`; `-"old plan"` leaves out a phrase    |
| `title:garden`  | Notes with `garden` in the title; `title:"garden plan"` too |

With the search box empty, a filter (notebook, folder, tag or date) lists every note it matches, newest first.

## Semantic search

On the Mac, search also finds notes by what they are about: `holiday plans` can find a note about a trip to Lisbon. A note found by meaning alone is marked **≈**.

It runs a model on your Mac, downloaded once (about 219 MB) from Hugging Face; your notes never leave the Mac. **Settings → Semantic Search** turns it off, or deletes the model to free the space. Agents' `search_notes` on this Mac uses the same setting.
