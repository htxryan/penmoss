---
title: The editor
description: Write notes with the slash menu, blocks, diagrams, math, pictures, files, Excalidraw drawings, embedded notes and line symbols.
---

This page shows you what the editor can do: the blocks you can insert, the markdown it understands as you type, pictures and files, Excalidraw diagrams, embedded notes, line symbols, the markdown source, and copy and paste.

Everything you write is saved as markdown. What you see in the editor is what the `.md` file in your repository holds.

## The title

The note's title sits above its first line, and the caret moves between them as it does between lines. Enter in the title, or ↓ on its last line, goes to the start of the note's first line. ↑ on the first line goes back to the end of the title, and Backspace at the start of a first line of plain text joins it to the title.

## The slash menu

Type `/` at the start of a line or after a space to open the slash menu. Keep typing to filter it, move with ↑ and ↓, and press Enter or Tab to insert. Escape closes it.

In the Mac app and on the web you can also right-click in a note, with no text selected, to open the same menu at that spot without typing `/`, or press the context-menu key or Shift+F10 to open it at the caret. Type to filter it as before; what you type shows at the top of the menu, not in the note. A right-click with text selected, or on a link, a picture, a drawing, a table, code or a comment, works as it did.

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

Each item is also in the [command palette](/docs/shortcuts/#the-command-palette) as **Insert: …**. In a table cell the menu offers only Inline Math, Link to Note, Image, File and Symbol.

## Markdown as you type

The editor turns markdown into formatting as you type it:

- `#` to `######` and a space make a heading.
- `-`, `*` or `+` and a space start a bulleted list; `1.` and a space a numbered one.
- `[ ]` or `[x]` and a space start a checklist item.
- `>` and a space start a quote; `> [!tip]` and a space a callout.
- ` ``` ` (or `~~~`), with an optional language, then a space or Enter, start a code block.
- `---` makes a divider.
- `| a | b |` then Enter makes a table.
- `**bold**`, `*italic*`, `~~strike~~`, `` `code` `` and `==highlight==` format text.
- `[text](https://…)` makes a link and `![alt](https://…)` a picture.
- `[[` starts a [link to a note](/docs/links/), and `![[` an [embed](#embedded-notes).
- `$x^2$` makes inline math and `$$` on its own line a math block.

## Formatting text

Select text to show the formatting toolbar: **Bold**, **Italic**, **Strikethrough**, **Inline Code**, **Highlight**, **Link**, **Comment**, **Copy As** and **Turn Into**. Alt+F10 moves the focus into it. **Turn Into** changes the block to Text, a heading, a list, a quote, a code block, a callout or a toggle.

The keys for each are on the [keyboard shortcuts](/docs/shortcuts/#formatting) page.

### On a phone

On a phone, in the Android app or in a [browser](/docs/browser/), a formatting bar sits above the keyboard. Swipe it sideways for the rest of its buttons:

- **+** opens the slash menu's blocks at the caret, without typing `/`.
- **Bold**, **Italic**, **Inline Code** and **Link**.
- **Text Style** turns the line into Text, a heading, a quote or a code block, or adds strikethrough or a highlight.
- **Block Actions** moves the block up or down, turns it into another kind of block, duplicates it or deletes it.
- **Bulleted List**, **Numbered List** and **Checklist**.
- **Symbol** toggles a line symbol.
- **Outdent** and **Indent** move a list item, or the lines of a code block, as Shift+Tab and Tab do.
- **Previous Cell**, **Next Cell**, **Add Row** and **Add Column**, while the caret is in a table.
- **Add a Picture**, **Attach a File**, **Undo** and **Redo**.

**Link** takes a web address, an email address or a phone link, on the Mac and on Android alike. An address without `https://` gets it (`penmoss.app`), an email address becomes a mail link, and a phone link starts with `tel:`. Plain words and other kinds of link are refused.

## Blocks

### Lists and checklists

Tab and Shift+Tab indent and outdent a list item. Click a checkbox to tick it.

### Tables

While the caret is in a table, a toolbar offers **Add Row Above**, **Add Row Below**, **Delete Row**, **Add Column Left**, **Add Column Right**, **Delete Column** and **Delete Table**. Tab and Shift+Tab move between cells, and Tab in the last cell adds a row. A table always has one header row.

### Callouts and toggles

A callout is a quote with a type, written `> [!type] Title`. Choose the type from the callout's **Callout type** menu, and type a title in **Callout title**. The types are note, abstract, info, todo, tip, success, question, warning, failure, danger, bug, example and quote; common aliases such as `tldr`, `hint`, `caution` and `error` work too.

A toggle is a callout that folds: `> [!note]-` starts folded and `> [!note]+` starts open. Whether a toggle is open is kept on each device and never written to the note.

### Code blocks

Pick the language from the block's **Code block language** menu: Plain Text, about 40 languages, or Mermaid Diagram. Code is highlighted in the theme's colours. **Copy** copies the code, and Tab indents by two spaces.

### Diagrams

A Mermaid diagram is a code block in the `mermaid` language. Penmoss draws it in place and follows your theme. Click the diagram, or **Edit**, to change its source, and **Preview** to draw it again. If the source has a mistake, the block says what Mermaid did not understand.

### Math

Math is written in LaTeX and drawn with KaTeX.

- **Inline:** `$x^2$`, with no space just inside the dollar signs. Select it and press Enter to edit it; Enter saves.
- **Block:** type `$$` on its own line, then Enter. Mod+Enter (⌘Enter on a Mac) saves, Escape cancels.

## Pictures and files

Add a picture by pasting it, dropping it on the note, choosing **Image** in the slash menu, or typing `![alt](https://…)`. Penmoss stores PNG, JPEG, GIF, WebP and AVIF pictures; SVG is not accepted.

Select a picture to resize it with its handle, and to set its **Alt text** and **Width**. On Android a picture is always as wide as the note allows, up to its own size, so it has no handle or **Width** there; the width set on the Mac stays for the Mac. **Copy** puts the picture on the clipboard, as a PNG, to paste into another app. Double-click it, or use **Open in Lightbox**, to see it full size: zoom up to 8× with the wheel, a pinch or a double-click, drag to pan, and step through the note's pictures with ← and →. Escape leaves full screen, then closes it.

Add any other file by dropping or pasting it, or with **File** in the slash menu. It shows as a chip with its name, size and type, with **Preview** for a PDF and a way to open or save a copy.

A picture or file can be up to 50 MB, however it is added: in the Mac or Android app, with `penmoss attach`, or by an agent.

Pictures and files are saved on the device first, so this works offline, and go to the repository with the next sync, in its `attachments/` folder. See [Notebooks on disk](/docs/reference/notebook-format/#attachments).

## Excalidraw Diagrams

Choose **Diagram: Excalidraw** in the slash menu (on Android, in the **+** sheet too) to sketch in [Excalidraw](https://excalidraw.com), a hand-drawn style drawing editor, which opens over the whole window, or the whole screen on a phone. Draw with its shapes, arrows, lines, pen and text, then press **Done** to put the drawing in the note, or **Cancel** to leave the note as it was. The editor follows your light or dark mode, and works offline.

While the editor is open, its bar is the window's title bar. In the Mac app you drag the window by its empty part, as you do the app's own, and it starts with **Back**, **Forward** and the pin (**Keep on Top**), then the editor's title, with **Cancel** and **Done** at the end. Back and Forward keep the drawing in the note, as Done does, then go.

On Android the editor fills the screen under the app's bar, which shows the editor's title with **Cancel** and **Done**. Draw with your finger or a stylus. The back gesture keeps the drawing, as Done does.

In the Mac app, to keep a copy of a drawing outside the note, open Excalidraw's menu (☰) in the editor's top-left corner:

- **Save to...** saves the drawing as an `.excalidraw` file, which Excalidraw, or excalidraw.com, opens again.
- **Export image...** saves it as a PNG or SVG picture, with or without its background, light or dark, at 1×, 2× or 3× size, and optionally with the scene embedded so Excalidraw can open the picture again. **Copy to clipboard** copies the PNG instead.

The Mac app asks where to save each file, in your Downloads folder unless you choose another. On Android the menu has only clearing the canvas and its background colour: the drawing is kept in the note itself. Nothing in the menu opens a file into the drawing.

The drawing shows in the note as a picture, as wide as you drew it. Click or tap it to select it. Point at it, or select it, and two buttons show in its top-right corner: **Edit Excalidraw Diagram** (the pencil) opens it in Excalidraw again, and **Delete Excalidraw Diagram** (the bin) removes it from the note. With the drawing selected, Enter edits it too, and Backspace or Delete removes it. Undo (⌘Z, or Ctrl+Z) brings a removed drawing back. A read-only note, such as an older version in History, shows the drawing without the buttons.

Each drawing is two files in the repository's `attachments/` folder: the Excalidraw scene, a `.excalidraw` file you can also open at excalidraw.com, and an `.svg` picture of it. The note shows the picture, linked to the scene, so GitHub and any markdown viewer show the drawing too:

```markdown
[![Excalidraw Diagram](attachments/9c1e…b2.svg)](attachments/41d7…0a.excalidraw)
```

Each edit saves a new pair of files and points the note at them; the old pair stays in `attachments/`, as a picture does when you remove it from a note. Agents reading the note see the same picture link. A drawing made on Android opens in the Mac app, and the other way round.

## Embedded notes

`![[Title]]` on a line of its own shows another note inside this one, and `![[Title#Heading]]` shows one section of it. You can also choose **Embed Note** in the slash menu. An embed is read-only and always up to date; open the note to edit it. Embeds inside embeds go three levels deep.

If the note or the heading does not exist, the embed says so. A note that embeds itself shows a link instead.

## Line symbols

Line symbols are small marks at the start of a line, such as ★ for important or ? for a question, drawn in colour in the gutter left of your text. They work on paragraphs, list and checklist items, headings and table cells.

The default symbols are the **Checkbox**, then ★ Important, ? Question, ! Follow-up, 💡 Idea and → Next, then **Strikethrough**. To add or remove one on the current line, or on every selected line:

- **On a Mac:** ⌃1 to ⌃9 toggle symbols 1 to 9, and ⌃0 opens the **Symbols…** picker.
- **Elsewhere:** Alt+Shift+1 to Alt+Shift+9, and Alt+Shift+0 for the picker.
- **Anywhere:** **Symbol** in the slash menu, or click a line's symbols.

In the picker, ↑ and ↓ move, Enter or Space toggles, a digit toggles that symbol, and Escape closes. **Edit Symbols…** at its foot opens **Settings → Symbols**. Each row there shows its symbol's key (⌃1 for the first on a Mac, or the key you gave it in Keyboard Shortcuts), then its glyph and colour, which you can change. Clicking a glyph opens the symbol picker: search symbols and emoji by name or a word for them (`arrow`, `idea`, `flag`), or paste any symbol into the search to use it. One another symbol already has is greyed out, and one that can't be a symbol (a letter, a digit or a markdown character such as `#`) says why. **Recently Used** shows the ones you picked last. An emoji (💡, 🔥, ✅) comes in its own colours, so its colour is greyed out and the row says **This emoji’s colour can’t be changed.** The colour it had is kept: change the glyph back to a symbol such as ★ and that colour returns. Notebook badges are different: an emoji typed as a badge's **Letter** sits on the badge's colour, which you can still choose. On Android, tap a symbol in **Settings → Symbols**, then **Choose Symbol…** for the same picker. A symbol's key follows its place in the list, so moving a row changes its key: drag the row by its handle, or press Alt+↑ or Alt+↓ on it. **Add** adds a symbol, the Checkbox, a Bulleted List Item, a Numbered List Item or Strikethrough, up to nine in all (the count shows beside it), and **Restore Defaults** puts back the seven above. **Change Their Shortcuts** opens Keyboard Shortcuts, where you can give each symbol another key. Removing a symbol leaves its glyph as plain text in your notes.

### Stacking symbols

Symbols stack: a line can carry several, side by side, in the order of your list. Adding one never replaces another, and adding one a line already has takes it off again. The gutter shows up to three on a line; a line with more shows the first two and a count, such as **+2**, and hovering it (or tapping the count) shows them all.

The gutter is only as wide as your note needs. In a note without symbols there is none, so your text starts at the edge of the page. It widens to fit the line with the most symbols, up to three, and narrows again as you remove them. Every line's text starts at the same place, with symbols or without, and typing on a line never moves it.

The **Checkbox** stacks too. On a plain line its key turns the line into a checklist item (☐), then ticks it (☑), then makes it a plain line again. On a bulleted or numbered list item, a heading or a table cell it adds a box to the line instead, so the item keeps its bullet or number and the rest of the list stays as it is: the same key ticks it, then takes it off. Click a box in the gutter to tick or untick it.

**Strikethrough** strikes the whole line's text through, while its other symbols stay as they are. Its key, or the picker, takes it off again.

**Bulleted List Item** and **Numbered List Item** turn the line into that kind of list item, or back. Each kind can take a slot from **Add** in **Settings → Symbols**, once.

### Symbols in markdown

In markdown a symbol is plain text: the glyph and a space after the list marker, checkbox or `#`, as in `- [ ] ★ Send the form` or `## ? Open questions`. Stacked symbols are written in the order of your list:

| On screen                               | In markdown             |
| --------------------------------------- | ----------------------- |
| A checklist item with ★                 | `- [ ] ★ Send the form` |
| A bulleted item with a box              | `- ☐ Buy milk`          |
| A numbered item with a ticked box and ★ | `1. ☑ ★ Call the bank`  |
| A heading with a box                    | `## ☐ Open questions`   |
| A struck-through line with ★            | `★ ⊘ Cancelled meeting` |

A box on a list item is ☐, or ☑ once ticked, and Strikethrough is ⊘, so any other markdown app or GitHub shows the same marks, and your notes' history keeps them exactly.

:::tip
If ⌃ and a digit switch Spaces on your Mac, rebind the symbols in **Settings → Keyboard Shortcuts**.
:::

## Moving blocks

Hover over a block to show its handle (⠿). Drag the handle to move the block, or click it to select the block. **Move Block Up** and **Move Block Down** are ⌥⇧↑ and ⌥⇧↓ (Alt+Shift+↑ and ↓ elsewhere). **Duplicate Block** and **Delete Block** are in the command palette, and on a phone all four are in the formatting bar's **Block Actions**.

## The markdown source

**Toggle Markdown Source** (⌘⇧M, or **Markdown Source** in the note's ⋯ menu) shows the note as plain markdown. The frontmatter is shown but read-only; you can edit the body, and your edits apply after a short pause. When you switch back, Penmoss shows the note as it stores it, which may be formatted slightly differently from what you typed.

Markdown Penmoss has no block for, such as raw HTML or footnotes, is kept exactly as written and shown as **Markdown kept as written**.

## Copy and paste

- **Copy** puts rich text and markdown on the clipboard together, so a paste into Mail gets formatting and a paste into a text editor gets markdown.
- **Copy as Markdown** (⌘⇧C) and **Copy as Rich Text** (⌘⌥⇧C) copy one or the other. With nothing selected they copy the whole note.
- **Copy Note as Markdown** and **Copy Note as Rich Text**, in the note's ⋯ menu, always copy the whole note.

When you paste:

- Formatted text from a web page, Google Docs or Word keeps its headings, lists, bold, italic and safe links, and loses the rest of its styling.
- Plain text that looks like markdown is read as markdown.
- ⌘⇧V pastes plain text.
- Code copied from VS Code becomes a code block in its language.
- A picture is stored in the note. A picture that only has a web address stays a link.
- A single web address becomes a link.
