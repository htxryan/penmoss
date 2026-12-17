---
title: The Editor
description: Markdown shortcuts, callouts, folding, tables, find and replace, pictures, embedded notes and line symbols.
---

Type `/` for the slash menu of every block.

## Markdown as you type

| Type                                                                | To get                                                        |
| ------------------------------------------------------------------- | ------------------------------------------------------------- |
| `#` to `######` and a space                                         | A heading                                                     |
| `-` or `1.` and a space                                             | A bulleted or numbered list                                   |
| `[ ]` and a space                                                   | A checklist item                                              |
| `>` and a space                                                     | A quote                                                       |
| ` ``` ` and an optional language, then Enter                        | A code block; ` ```mermaid ` draws a diagram                  |
| `---`                                                               | A divider                                                     |
| `\| a \| b \|` then Enter                                           | A table                                                       |
| `**bold**`, `*italic*`, `~~strike~~`, `` `code` ``, `==highlight==` | That formatting                                               |
| `[text](https://…)`, `![alt](https://…)`                            | A link; a picture                                             |
| `[[`, `![[`                                                         | A [link to a note](/docs/links/); an [embed](#embedded-notes) |
| `$x^2$`; `$$` on its own line                                       | Inline math; a math block (LaTeX)                             |

## Blocks

- **Callouts:** `> [!note] Title`, with a type such as `tip`, `warning` or `danger`.
- **Toggles:** a callout that folds: `> [!note]-` starts folded, `> [!note]+` open.
- **Folding:** the chevron beside a heading, or a list item with items under it, folds it. **Fold All** and **Unfold All** are in the note's ⋯ menu. Folds are kept on this device.

## Tables

- Enter goes to the cell below, adding a row after the last; Shift+Enter starts a new line in the cell.
- Drag a row's grip, at its left, or a column's, above it, to move it, or use the table's toolbar. The header row stays first.
- **Align Left**, **Align Centre** and **Align Right** in the toolbar align a column.
- Drag a header cell's right edge to widen its column, and double-click it to reset. Widths are kept on this device only.

## Find and Replace

**Find in Note** (⌘F) searches the open note, and **Find and Replace** (⌘⌥F) replaces what it finds. **Find Options** turns on Match Case, Whole Word or Regular Expression; with a regular expression, `$1` in the replacement is the first group.

## Pictures and files

Paste or drop any file, up to 50 MB. Pictures can be PNG, JPEG, GIF, WebP or AVIF, not SVG.

## Embedded notes

`![[Title]]` on a line of its own shows another note inside this one, read-only; `![[Title#Heading]]` shows one section.

## Drawings

Type `/` and choose **Diagram: Excalidraw** to draw.

## Line symbols

Line symbols are marks at the start of a line, such as ★ or ?, set in **Settings → Symbols**.

| Where     | Toggle symbol 1 to 9 | Pick one    |
| --------- | -------------------- | ----------- |
| Mac       | ⌃1 to ⌃9             | ⌃0          |
| Elsewhere | Alt+Shift+1 to 9     | Alt+Shift+0 |

## The markdown source

**Toggle Markdown Source** (⌘⇧M) shows the note as markdown, to edit as text.

## Copy and paste

⌘C copies rich text and markdown together, so a mail app gets formatting and a text editor markdown. ⌘⇧C copies markdown only, and ⌘⇧V pastes plain text.
