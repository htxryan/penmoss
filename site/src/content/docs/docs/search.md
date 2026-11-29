---
title: Search
description: Find notes by their words, and on the Mac by their meaning, with filters for notebook, folder, tag and date.
---

**Search Notes…** (⌘⇧F, or **Search** in the sidebar) searches every notebook, on your device and offline. To jump to a note by its title, use **Quick Open Note…** (⌘P).

Enter or a click opens a result in the tab you are in; ⌘↩ opens it in a [new tab](/docs/install/mac/#tabs).

## Search by words

Type words to find notes with all of them. The last word matches as you type, and a word matches inside a longer one: `moss` finds Penmoss.

| You type        | It finds                                                    |
| --------------- | ----------------------------------------------------------- |
| `garden plan`   | Notes with both words                                       |
| `"garden plan"` | Notes with that phrase                                      |
| `gard*`         | Words that start with `gard`                                |
| `-draft`        | Notes without `draft`; `-"old plan"` leaves out a phrase    |
| `title:garden`  | Notes with `garden` in the title; `title:"garden plan"` too |

## Filters

Narrow the results by **Notebook**, **Folder**, **Tag**, and **Updated** (Any Time, Past Day, Past Week, Past Month or Past Year). With the search box empty, a filter lists every note it matches, newest first.

## Semantic search

On the Mac, search also finds notes by what they are about: `holiday plans` can find a note about a trip to Lisbon.

- A note found by meaning alone is marked **≈**, and opens at the section that matched.
- **Words only** says why meaning couldn't answer, such as the model still downloading.

It runs a model on your Mac, downloaded once (about 219 MB) from Hugging Face. Your notes never leave the Mac.

**Settings → Semantic Search** controls it:

| Row                 | What it does                                                                                                 |
| ------------------- | ------------------------------------------------------------------------------------------------------------ |
| **Semantic Search** | On or off. Off, search uses words only.                                                                      |
| Status              | Not downloaded, Downloading, Indexing or Ready, with how many notes it has read.                             |
| Model               | Its size and licence. **Delete Model…** frees the space and turns Semantic Search off.                       |
| **Semantic Index**  | The index's size. **Recreate Index…** (while on) rebuilds it; **Delete Index…** (while off) frees its space. |

Agents' `search_notes` on this Mac uses the same setting ([MCP tools](/docs/reference/mcp/#search_notes)). Android, browsers and Claude through a relay search by words only.
