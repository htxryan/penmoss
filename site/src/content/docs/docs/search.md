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

Narrow the results by **Notebook**, **Folder**, **Tag**, and **Updated** (Any Time, Past Day, Past Week, Past Month or Past Year). With the search box empty, a filter lists every note it matches, newest first: choosing a tag anywhere in Penmoss opens Search this way.

## Semantic search

On the Mac, search also finds notes by what they are about: `holiday plans` can find a note about a trip to Lisbon.

- Results for your words show at once; half a second after you stop typing, results for words and meaning together replace them.
- A note found by meaning alone is marked **≈**, and opens at the section that matched.
- **Words only** says why meaning couldn't answer, such as the model still downloading.

It runs a small model, EmbeddingGemma, on your Mac. Penmoss downloads it once (about 219 MB) from Hugging Face. Your notes never leave the Mac, and the model and its index stay in `~/.penmoss`. The Gemma Terms of Use apply to the model.

**Settings → Semantic Search** controls it:

| Row                 | What it does                                                                                                                         |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| **Semantic Search** | On or off. Off, search uses words only; the model stays, so turning it on again needs no download.                                   |
| Status              | Not downloaded, Downloading, Indexing or Ready, with how many notes it has read.                                                     |
| Model               | Its size and licence. **Delete Model…** frees the space and turns Semantic Search off.                                               |
| **Semantic Index**  | The index's size. **Recreate Index…** (while on) builds it again if results look odd; **Delete Index…** (while off) frees its space. |

Agents' `search_notes` on this Mac uses the same setting ([MCP tools](/docs/reference/mcp/#search_notes)). Android, browsers and Claude through a relay search by words only.
