---
title: Links and the Graph
description: Link notes with wikilinks, see what links to a note, and explore your notes as a graph.
---

## Link to a note

Type `[[` and part of a note's title, then pick it.

| You type                 | You get                                                          |
| ------------------------ | ---------------------------------------------------------------- |
| `[[Garden plan]]`        | A link to the note                                               |
| `[[Garden plan#Spring]]` | A link to its Spring heading                                     |
| `[[Garden plan\|plans]]` | A link that reads "plans"                                        |
| `![[Garden plan]]`       | The note [embedded](/docs/editor/#embedded-notes)                |
| `PEN-12`                 | Auto-link to the note with that [key](/docs/organise/#note-keys) |

### Aliases

Give a note other names in an `aliases` [property](/docs/organise/#properties), a list such as `PM, Penmoss Plan`. `[[`, Quick Open, Search and Unlinked Mentions find the note by any of them; picking one writes `[[Title|Alias]]`.

## Backlinks

A note's **Links** tab lists the notes that link to it, then the notes it links to and those it names without a link. **Link** turns every mention of a note into a link to it.

## The graph

**Graph** (⌘⌥G) draws your notes and the links between them.

**Filter** takes a [search](/docs/search/), operators and all: `tag:garden -path:Archive` shows only those notes. **Colour Groups** colours the notes each search finds; a note takes the first group that finds it. The notebook keeps its filters and groups, so every device shows its graph the same way. On Android they're under the graph's **Filters** button.

**Display and Forces** sizes the nodes, links and titles, and sets how hard notes pull together and push apart. The notebook keeps these too.
