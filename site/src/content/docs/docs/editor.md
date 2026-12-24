---
title: The Editor
description: Markdown shortcuts, callouts, tables, find and replace, pictures, embedded notes and line symbols.
---

Type `/` for the slash menu of every block.

## Markdown as you type

| Type                                                                | To get                                                        |
| ------------------------------------------------------------------- | ------------------------------------------------------------- |
| `#` to `######` and a space                                         | A heading                                                     |
| `-` or `1.` and a space                                             | A bulleted or numbered list                                   |
| `[ ]` and a space                                                   | A checklist item                                              |
| `📅 2026-12-24` in a checklist item                                 | Its [due date](#due-dates)                                    |
| `>` and a space                                                     | A quote                                                       |
| ` ``` ` and an optional language, then Enter                        | A code block; ` ```mermaid ` draws a diagram                  |
| `---`                                                               | A divider                                                     |
| `\| a \| b \|` then Enter                                           | A table                                                       |
| `**bold**`, `*italic*`, `~~strike~~`, `` `code` ``, `==highlight==` | That formatting                                               |
| `[text](https://…)`, `![alt](https://…)`                            | A link; a picture                                             |
| `[[`, `![[`                                                         | A [link to a note](/docs/links/); an [embed](#embedded-notes) |
| `$x^2$`; `$$` on its own line                                       | Inline math; a math block (LaTeX)                             |
| `[^1]` and a line `[^1]: text`; `^[text]`                           | A footnote; one written in place                              |
| `%%text%%`; `%%` on its own line, then Enter                        | A [hidden comment](#hidden-comments); a block of them         |

## Blocks

- **Callouts:** `> [!note] Title`, with a type such as `tip`, `warning` or `danger`.
- **Toggles:** a callout that folds: `> [!note]-` starts folded, `> [!note]+` open.

## Due dates

Type `/due` in a checklist item to give it a due date. It is text in the item, `📅 2026-12-24`, the format of Obsidian's Tasks plugin, and `[due:: 2026-12-24]` is read too. To see what is due across your notes, sort **Tasks** in the sidebar **By Due Date**.

## Tables

Shift+Enter starts a new line in a cell. Double-click a column's edge to reset its width; widths stay on this device.

## Find and Replace

With **Regular Expression** on in **Find Options**, `$1` in the replacement is the first group.

## Hidden comments

Text between `%%` shows only while you edit, but stays in the note's markdown, where agents and anyone with the notebook can read it.

## Pictures and files

Paste or drop any file, up to 50 MB. Pictures can be PNG, JPEG, GIF, WebP or AVIF, not SVG.

## Embedded notes

`![[Title]]` on a line of its own shows another note inside this one, read-only; `![[Title#Heading]]` shows one section.

## Drawings

Turn on **Excalidraw** in **Settings → Plugins**, then type `/` and choose **Diagram: Excalidraw** to draw. While it's off, a drawing shows as its picture.

## Line symbols

Line symbols are marks at the start of a line, such as ★ or ?, set in **Settings → Symbols**. Turn on **Line Symbols** in **Settings → Plugins** first.

| Where     | Toggle symbol 1 to 9 | Pick one    |
| --------- | -------------------- | ----------- |
| Mac       | ⌃1 to ⌃9             | ⌃0          |
| Elsewhere | Alt+Shift+1 to 9     | Alt+Shift+0 |

## The markdown source

**Toggle Markdown Source** (⌘⇧M) shows the note as markdown, to edit as text.

## Copy and paste

⌘C copies rich text and markdown together, so a mail app gets formatting and a text editor markdown. ⌘⇧C copies markdown only, and ⌘⇧V pastes plain text.

## Print

**File → Print…** prints the note, or saves it as a PDF from the print panel. In a browser, choose Print in its own menu, since ⌘P (Ctrl+P) is Quick Open.
