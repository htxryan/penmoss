---
title: The editor
description: Write notes with the slash menu, markdown, formatting, blocks, pictures, files, drawings, embedded notes and line symbols.
---

Everything you write is saved as markdown: what you see is what the note's `.md` file holds.

The note's title sits above its first line, and the caret moves between them as between lines.

## The slash menu

Type `/` at the start of a line or after a space. Keep typing to filter, move with ↑ and ↓, and press Enter or Tab to insert; Escape closes it.

On the Mac and in a browser, you can also right-click in a note with nothing selected, or press Shift+F10, to open the same menu there without typing `/`. On a phone, **+** on the formatting bar opens it.

| Item                | Also found by                      | In markdown      |
| ------------------- | ---------------------------------- | ---------------- |
| Text                | paragraph, plain                   |                  |
| Heading 1, 2, 3     | h1, h2, h3, title, section         | `#`, `##`, `###` |
| Bulleted List       | bullet, ul                         | `-`              |
| Numbered List       | ordered, number, ol                | `1.`             |
| Checklist           | todo, task, checkbox               | `- [ ]`          |
| Quote               | blockquote, citation               | `>`              |
| Divider             | rule, hr, line, separator          | `---`            |
| Code Block          | snippet, fence, pre                | ` ``` `          |
| Table               | grid, columns, rows                | `\| a \| b \|`   |
| Callout             | admonition, note, info, aside      | `> [!note]`      |
| Toggle              | collapse, fold, details, expand    | `> [!note]-`     |
| Diagram: Mermaid    | diagram, mermaid, flowchart, chart | ` ```mermaid `   |
| Diagram: Excalidraw | excalidraw, draw, drawing, sketch  |                  |
| Math Block          | equation, formula, latex, katex    | `$$`             |
| Inline Math         |                                    | `$x$`            |
| Link to Note        | wikilink, reference, backlink      | `[[`             |
| Embed Note          | transclude, include, section       | `![[`            |
| Image               | picture, photo, upload, screenshot |                  |
| File                | attachment, pdf, document          |                  |
| Symbol              | signifier, important, idea, star   |                  |

Headings 4 to 6 are in the command palette and on [keys](/docs/shortcuts/#formatting). Each item is also a command, **Insert: …**, in the [command palette](/docs/shortcuts/#the-command-palette). In a table cell the menu offers only inline items.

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

## Formatting text

Select text to show the formatting toolbar: **Bold**, **Italic**, **Strikethrough**, **Inline Code**, **Highlight**, **Link**, **Comment**, **Copy As** and **Turn Into**. **Turn Into** changes the block to text, a heading, a list, a quote, a code block, a callout or a toggle. The keys are on [Keyboard shortcuts](/docs/shortcuts/#formatting).

**Link** takes a web address, an email address or a `tel:` link; an address without `https://` gets it.

### On a phone

On Android, and in a [browser](/docs/browser/) on a phone, a formatting bar sits above the keyboard. Swipe it sideways for more:

- **+** opens the slash menu's blocks at the caret.
- **Bold**, **Italic**, **Inline Code** and **Link**.
- **Text Style**: text, a heading, a quote or a code block, strikethrough or a highlight.
- **Block Actions**: move the block up or down, turn it into another block, duplicate it or delete it.
- **Bulleted List**, **Numbered List** and **Checklist**.
- **Symbol**: a [line symbol](#line-symbols).
- **Outdent** and **Indent**, as Shift+Tab and Tab.
- **Previous Cell**, **Next Cell**, **Add Row** and **Add Column**, in a table.
- **Add a Picture**, **Attach a File**, **Undo** and **Redo**.

## Blocks

- **Lists:** Tab and Shift+Tab indent and outdent an item. Click a checkbox to tick it.
- **Tables:** while the caret is in one, a toolbar adds and deletes rows and columns, or the table. Tab moves to the next cell, and adds a row in the last.
- **Callouts:** a quote with a type, `> [!type] Title`. Pick the type (note, tip, warning, danger and nine more) from the callout's menu, and type its title. Each type is in the slash menu too: type `/warning` for **Warning Callout**.
- **Toggles:** a callout that folds: `> [!note]-` starts folded, `> [!note]+` open. Whether it's open is kept on each device.
- **Code blocks:** pick the language from the block's menu (about 40, or Mermaid Diagram). **Copy** copies the code; Tab indents by two spaces.
- **Mermaid diagrams:** a code block in the `mermaid` language, drawn in place in your theme's colours. Click it to edit the source; a mistake shows what Mermaid didn't understand.
- **Math:** LaTeX, drawn with KaTeX. `$x^2$` is inline (select it and press Enter to edit); `$$` on its own line starts a block (⌘Enter saves, Escape cancels).

## Pictures and files

- **Add a picture** by pasting or dropping it, or with **Image** in the slash menu. PNG, JPEG, GIF, WebP and AVIF are stored in the note; SVG isn't accepted.
- **Select a picture** to resize it by its handle, and set its **Alt text** and **Width**. **Copy** copies it as a PNG.
- **See it full size:** double-click it, or choose **Open in Lightbox**. Zoom to 8×, drag to pan, and step through the note's pictures with ← and →.
- **Add any other file** by dropping or pasting it, or with **File**. It shows as a chip with its name, size and type, with **Preview** for a PDF, and **Open** or **Download**.

Pictures and files can be up to 50 MB. They're saved on the device first and go to the repository's `attachments/` folder at the next sync ([Notebooks on disk](/docs/reference/notebook-format/#attachments)).

## Excalidraw diagrams

**Diagram: Excalidraw** opens [Excalidraw](https://excalidraw.com), a hand-drawn style editor, over the window. Draw, then choose **Done** to put the drawing in the note, or **Cancel**. It follows your light or dark mode, and works offline.

- **Edit or delete it:** point at the drawing for **Edit Excalidraw Diagram** (the pencil) and **Delete Excalidraw Diagram** (the bin), or select it and press Enter or Delete.
- **Save a copy** (Mac): Excalidraw's menu (☰) has **Save to...** for an `.excalidraw` file and **Export image...** for a PNG or SVG.
- **On Android** it fills the screen; the back gesture keeps the drawing, as **Done** does.

The note shows the drawing as a picture linked to its scene, so GitHub and other markdown viewers show it too.

## Embedded notes

`![[Title]]` on a line of its own, or **Embed Note** in the slash menu, shows another note inside this one; `![[Title#Heading]]` shows one section. An embed is read-only and always up to date. Embeds inside embeds go three levels deep.

## Line symbols

Line symbols are small coloured marks at the start of a line, such as ★ for important or ? for a question, drawn in the gutter left of the text. They work on paragraphs, list and checklist items, headings and table cells.

The defaults are the **Checkbox**, ★ Important, ? Question, ! Follow-up, 💡 Idea, → Next and **Strikethrough**. To toggle one on the current line, or every selected line:

| Where     | Toggle symbol 1 to 9                                    | Open the **Symbols…** picker |
| --------- | ------------------------------------------------------- | ---------------------------- |
| Mac       | ⌃1 to ⌃9                                                | ⌃0                           |
| Elsewhere | Alt+Shift+1 to 9                                        | Alt+Shift+0                  |
| Anywhere  | **Symbol** in the slash menu, or click a line's symbols |                              |

Symbols stack: a line can have several, in your list's order, and adding one it has takes it off. The gutter shows up to three, then a count such as **+2**.

- **Checkbox** turns a plain line into a checklist item, ticks it, then makes it plain again. On a list item, heading or table cell it adds a box beside the bullet or number instead.
- **Strikethrough** strikes the whole line through.
- **Bulleted List Item** and **Numbered List Item** (add them in Settings) turn the line into that kind of item, and back.

### Change your symbols

**Settings → Symbols** (or **Edit Symbols…** in the picker):

- **Change a symbol:** click its glyph to search symbols and emoji by name, or paste any symbol; click its colour to change it. An emoji keeps its own colours.
- **Reorder:** drag a row, or press Alt+↑ or Alt+↓. A symbol's key follows its place.
- **Add** a symbol, the Checkbox, a list item or Strikethrough, up to nine in all. **Restore Defaults** puts back the seven above.
- **Change Their Shortcuts** opens Keyboard Shortcuts. If ⌃ and a digit switch Spaces on your Mac, rebind them there.

Removing a symbol leaves its glyph as plain text in your notes.

### Symbols in markdown

A symbol is plain text after the list marker, checkbox or `#`, so other apps and GitHub show it too:

| On screen                               | In markdown             |
| --------------------------------------- | ----------------------- |
| A checklist item with ★                 | `- [ ] ★ Send the form` |
| A bulleted item with a box              | `- ☐ Buy milk`          |
| A numbered item with a ticked box and ★ | `1. ☑ ★ Call the bank`  |
| A heading with a box                    | `## ☐ Open questions`   |
| A struck-through line with ★            | `★ ⊘ Cancelled meeting` |

## Moving blocks

Point at a block to show its handle (⠿): drag it to move the block, or click it to select the block.

| Action                                | Mac             | Elsewhere       |
| ------------------------------------- | --------------- | --------------- |
| **Move Block Up**                     | ⌥⇧↑             | Alt+Shift+↑     |
| **Move Block Down**                   | ⌥⇧↓             | Alt+Shift+↓     |
| **Duplicate Block**, **Delete Block** | Command palette | Command palette |

On a phone, all four are in the formatting bar's **Block Actions**.

## The markdown source

**Toggle Markdown Source** (⌘⇧M) shows the note as plain markdown. Edit the body there; the frontmatter is read-only. Penmoss may tidy the formatting when you switch back.

Markdown Penmoss has no block for, such as raw HTML or footnotes, is kept exactly as written and shown as **Markdown kept as written**. A note saved by a newer version of Penmoss, with blocks this one doesn't know, opens read-only until you update.

## Copy and paste

| Command                                              | Copies                                                                        |
| ---------------------------------------------------- | ----------------------------------------------------------------------------- |
| **Copy** (⌘C)                                        | Rich text and markdown together: Mail gets formatting, a text editor markdown |
| **Copy as Markdown** (⌘⇧C)                           | Markdown only; with nothing selected, the whole note                          |
| **Copy as Rich Text** (⌘⌥⇧C)                         | Rich text only; with nothing selected, the whole note                         |
| **Copy Note as Markdown**, **as Rich Text** (⋯ menu) | Always the whole note                                                         |

Pasting keeps the headings, lists, bold, italic and links of formatted text, reads plain text that looks like markdown as markdown, and turns code from VS Code into a code block. ⌘⇧V pastes plain text.
