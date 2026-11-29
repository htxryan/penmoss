---
title: Links and the graph
description: Link notes with wikilinks, see what links to a note, and explore your notes as a graph.
---

## Link to a note

Type `[[` and part of a note's title, then pick it, or choose **Create "…"** to make a note with that title. Type `#` after the title to link to one of its headings.

| You type                 | You get                                           |
| ------------------------ | ------------------------------------------------- |
| `[[Garden plan]]`        | A link to the note                                |
| `[[Garden plan#Spring]]` | A link to its Spring heading                      |
| `[[Garden plan\|plans]]` | A link that reads "plans"                         |
| `![[Garden plan]]`       | The note [embedded](/docs/editor/#embedded-notes) |

- **Open a link:** click it, or move into it and press Enter. A link to a note that doesn't exist yet looks different; clicking it makes the note.
- **On the Mac:** ⌘-click opens it in a [new tab](/docs/install/mac/#tabs) behind, ⌘⇧-click in front, and ⌥-click in a [window of its own](/docs/install/mac/#note-windows). Backlinks and the graph open notes the same ways.
- **Links stay inside one notebook.**

Renaming a note keeps its links: they point to the note, not its title, so they show the new title at once, and the markdown of the notes linking to it is rewritten at the next sync.

## Backlinks

The note panel's **Metadata** tab (⌘⌥⇧I) lists the notes that refer to this one:

- **Linked Mentions:** notes that link to it or embed it (marked **Embeds**).
- **Unlinked Mentions:** notes that mention its title without a link.

## The local graph

The note panel's **Local Graph** tab shows the note, the notes it links to and the notes linking to it. **Depth** reaches 1 to 3 links out. Click a note to open it, or choose **Open Full Graph**.

## The graph

**Graph** (⌘⇧G, or **Graph** in the sidebar) draws each note as a dot and each link as a line, coloured by top-level folder, with a legend. Click a note to open it.

| Control             | What it does                                      |
| ------------------- | ------------------------------------------------- |
| **All Notes**       | Every note, or only the notes around the open one |
| **Depth**           | How many links out from the open note             |
| **Folder**, **Tag** | Only the notes in one folder or with one tag      |
| **Tags as Nodes**   | Draws each tag as a dot, joined to its notes      |
| **Unlinked Notes**  | Shows or hides notes with no links                |

On Android, the **Find a note** field brings a note to the middle. A notebook of more than 1,500 notes opens around the newest note; **Show Everything** draws the rest.
