---
title: The editor
description: Write notes with the slash menu, markdown, blocks, pictures, files, drawings, embedded notes and line symbols.
---

## The slash menu

Type `/` at the start of a line or after a space, then type to filter and press Enter. Right-click with nothing selected, or press Shift+F10, to open it too.

## Markdown as you type

| Type                                                                | To get                                                        |
| ------------------------------------------------------------------- | ------------------------------------------------------------- |
| `#` to `######` and a space                                         | A heading                                                     |
| `-`, `*` or `+` and a space; `1.` and a space                       | A bulleted or numbered list                                   |
| `[ ]` or `[x]` and a space                                          | A checklist item                                              |
| `>` and a space; `> [!tip]` and a space                             | A quote; a callout                                            |
| ` ``` ` and an optional language, then Enter                        | A code block                                                  |
| `---`                                                               | A divider                                                     |
| `\| a \| b \|` then Enter                                           | A table                                                       |
| `**bold**`, `*italic*`, `~~strike~~`, `` `code` ``, `==highlight==` | That formatting                                               |
| `[text](https://…)`, `![alt](https://…)`                            | A link; a picture                                             |
| `[[`, `![[`                                                         | A [link to a note](/docs/links/); an [embed](#embedded-notes) |
| `$x^2$`; `$$` on its own line                                       | Inline math; a math block                                     |

### On a phone

The formatting bar above the keyboard scrolls sideways for more. **+** opens the slash menu, and **Block Actions** moves, duplicates or deletes a block.

## Blocks

- **Tables:** Tab moves to the next cell, and adds a row in the last.
- **Callouts:** `> [!type] Title`, such as `> [!warning]`; type `/warning` for **Warning Callout**.
- **Toggles:** a callout that folds: `> [!note]-` starts folded, `> [!note]+` open.
- **Code blocks:** Tab indents by two spaces. A code block in the `mermaid` language is drawn as a diagram; click it to edit the source.
- **Math:** LaTeX. `$x^2$` is inline (select it and press Enter to edit); `$$` on its own line starts a block (⌘Enter saves, Escape cancels).

## Pictures and files

- **Paste or drop** a picture or any other file, up to 50 MB. Pictures can be PNG, JPEG, GIF, WebP or AVIF, not SVG.
- **Double-click a picture** (**Open in Lightbox**) to see it full size; ← and → step through the note's pictures.

## Excalidraw diagrams

**Diagram: Excalidraw**, in the slash menu, opens [Excalidraw](https://excalidraw.com). Choose **Done** to put the drawing in the note; on Android, the back gesture does the same.

## Embedded notes

`![[Title]]` on a line of its own, or **Embed Note** in the slash menu, shows another note inside this one, read-only; `![[Title#Heading]]` shows one section.

## Line symbols

Line symbols are coloured marks at the start of a line, such as ★ for important or ? for a question. A line can have several.

| Where     | Toggle symbol 1 to 9                                    | Open the **Symbols…** picker |
| --------- | ------------------------------------------------------- | ---------------------------- |
| Mac       | ⌃1 to ⌃9                                                | ⌃0                           |
| Elsewhere | Alt+Shift+1 to 9                                        | Alt+Shift+0                  |
| Anywhere  | **Symbol** in the slash menu, or click a line's symbols |                              |

The **Checkbox** symbol turns a line into a checklist item, ticks it, then makes it plain again.

### Change your symbols

In **Settings → Symbols**, pick up to nine. A symbol's key follows its place in the list. If ⌃ and a digit switch Spaces on your Mac, rebind them in **Keyboard Shortcuts**.

## Moving blocks

Drag a block by its handle (⠿), or press ⌥⇧↑ or ⌥⇧↓ (Alt+Shift+↑ or ↓).

## The markdown source

**Toggle Markdown Source** (⌘⇧M) shows the note as plain markdown to edit. A note saved by a newer version of Penmoss opens read-only until you update.

## Copy and paste

| Command                      | Copies                                                                        |
| ---------------------------- | ----------------------------------------------------------------------------- |
| **Copy** (⌘C)                | Rich text and markdown together: Mail gets formatting, a text editor markdown |
| **Copy as Markdown** (⌘⇧C)   | Markdown only; with nothing selected, the whole note                          |
| **Copy as Rich Text** (⌘⌥⇧C) | Rich text only; with nothing selected, the whole note                         |

Pasting keeps the formatting of formatted text, and reads plain text that looks like markdown as markdown. ⌘⇧V pastes plain text.
