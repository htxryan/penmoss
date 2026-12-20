---
title: Build a Plugin
description: A plugin's manifest, the files it runs from, the calls and events its frames have, and how to publish it.
---

A plugin is a folder: a `penmoss-plugin.json` and the web files it shows.

## The manifest

```json
{
  "id": "com.example.cards",
  "name": "Cards",
  "version": "1.0.0",
  "api": 1,
  "description": "Index cards.",
  "author": "Example",
  "kinds": [
    {
      "id": "card",
      "name": "Card",
      "icon": "file",
      "storage": "files",
      "extension": "card",
      "viewer": "viewer.html",
      "new": { "title": "New Card…" },
      "views": [
        { "id": "front", "title": "Front" },
        { "id": "both", "title": "Both Sides", "wide": true }
      ]
    }
  ],
  "commands": [{ "id": "shuffle", "title": "Shuffle Cards", "when": "kind:card" }],
  "panels": [{ "id": "outline", "title": "Outline", "view": "outline.html" }],
  "permissions": ["comments"],
  "network": ["api.example.com"]
}
```

| Field         | What it does                                                                                                 |
| ------------- | ------------------------------------------------------------------------------------------------------------ |
| `kinds`       | Each kind of item it adds. `viewer` is the file that shows one; `new` adds **New Card…** to the menus.       |
| `views`       | 2 to 4 ways a kind's viewer shows an item, as a switch above it. A `wide` one shows only where there's room. |
| `commands`    | Shown in the command palette while one of its frames is open; `when: "kind:card"` limits it to that kind.    |
| `panels`      | Tabs in the side panel of its own items.                                                                     |
| `permissions` | `comments`, and `contentFrames` to show the item's own files in a frame of their own (`frames.page`).        |
| `network`     | The only hosts its frames can load from or send to.                                                          |
| `blocks`      | Kinds of block in notes ([below](#blocks)).                                                                  |
| `tools`       | Tools agents get over MCP ([below](#agent-tools)).                                                           |
| `service`     | With `"api": 2`, a page run unseen that answers the editor ([below](#editor-suggestions-and-actions)).       |
| `baseViews`   | Layouts for bases, such as a map ([below](#base-layouts)). Needs the `bases` permission.                     |

## Its frames

Each viewer and panel runs in a frame sealed off from Penmoss: no cookies, storage or pages of the app's, and no network beyond `network`. Relative paths in HTML, CSS, module imports, `fetch`, `XMLHttpRequest` and workers reach the plugin's own files. A path a script builds and sets on an element (`img.src = name + '.png'`) doesn't: use `fetch` and a blob URL.

## `window.penmoss`

`penmoss.call(method, params)` returns a promise; `penmoss.on(event, listener)` listens. `penmoss.context.item` is the item opened, and `penmoss.theme` its colours (also set as `--pm-*` CSS variables).

| Call                                                                   | What it does                                                                                                                                                  |
| ---------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `item.files.list`                                                      | The item's files: `path`, and `kind` (`text` or `attachment`).                                                                                                |
| `item.files.read` `{ path }`                                           | A text file's contents.                                                                                                                                       |
| `item.files.write` `{ path, text }`                                    | Writes a text file.                                                                                                                                           |
| `item.files.delete`, `item.files.rename`                               | `{ path }`; `{ from, to }`.                                                                                                                                   |
| `item.files.open` `{ path }`                                           | Follows a text file live: `{ text, version }`.                                                                                                                |
| `item.files.change` `{ path, version, changes }`                       | Edits it: each change `[from, to, text]`. Answers `{ version }`, or `{ stale: true }` if someone edited it first: apply their changes, then send yours again. |
| `item.files.close` `{ path }`                                          | Stops following it.                                                                                                                                           |
| `item.files.upload` `{ path, bytes }`                                  | Adds a file of up to 20 MB.                                                                                                                                   |
| `storage.get`, `storage.set`, `storage.delete`, `storage.list`         | Key-value data kept in the item (legacy `storage.get`/`set` without a key reads or writes the whole JSON object).                                             |
| `storage.collection.*` (`add`, `get`, `update`, `delete`, `list`)      | Structured records in a named collection, merged field by field.                                                                                              |
| `chat.send` `{ message }`, `chat.status`                               | Sends a message to the page's Chat thread, or reports whether one is connected. Needs `"chat"` in `page.json`.                                                |
| `comments.list`                                                        | The item's comment threads. Needs `comments`.                                                                                                                 |
| `comments.compose`, `comments.reveal`                                  | Opens Comments to write one, or to show `{ thread }`.                                                                                                         |
| `frames.page`                                                          | A frame URL showing the item's own files. Needs `contentFrames`.                                                                                              |
| `ui.toast` `{ text }`, `ui.openNote` `{ id }`, `ui.openLink` `{ url }` | What they say.                                                                                                                                                |

| Event               | When                                                                                              |
| ------------------- | ------------------------------------------------------------------------------------------------- |
| `item.files`        | Someone else changed its files: `{ paths }`.                                                      |
| `item.file.changed` | Someone else edited a file you follow: `{ path, version, change }`, or `{ path, deleted: true }`. |
| `item.view`         | The person switched views: `{ view }`.                                                            |
| `item.meta`         | The item was renamed: `{ title }`.                                                                |
| `comments`          | Its threads changed.                                                                              |
| `command`           | One of its commands ran: `{ id }`.                                                                |
| `storage.changed`   | The item's saved data changed: `{ keys, sharedKeys, collections, local }`.                        |
| `theme`             | The app's theme changed.                                                                          |

A refused call rejects with an error whose `code` is `not_allowed` and whose message names the permission it needs.

## Blocks

A block is a picture in a note, linked to its source file; choosing it opens the plugin's editor.

```json
"blocks": [
  {
    "id": "stamp",
    "name": "Stamp",
    "source": "stamp",
    "picture": "svg",
    "editor": "editor.html",
    "insert": { "title": "Stamp", "keywords": ["seal"] },
    "agentGuide": "stamp-guide.md",
    "agentView": "stamp-view.html"
  }
]
```

| Field        | What it does                                                                                                                                                   |
| ------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `source`     | The source file's extension.                                                                                                                                   |
| `picture`    | `svg` or `png`.                                                                                                                                                |
| `insert`     | Its name in the note's + and `/` menus; the command palette has **Insert: Stamp**.                                                                             |
| `agentGuide` | A Markdown file that tells agents how to write a good source file.                                                                                             |
| `agentView`  | One self-contained HTML file that shows a block in an agent's chat, as an MCP App. It gets the block's source as the tool result's `structuredContent.source`. |

The editor calls `block.open` for `{ source, title, dark, render }` (`source` is null for a new block), then `block.done` with `{ source, picture, alt }` as bytes, or `block.cancel`. It listens for `block.finish`, the app's **Done**.

When an agent makes or changes a block, the apps open the editor hidden, with `render: true`, to draw its picture: call `block.done` as soon as it's drawn.

## Editor suggestions and actions

With `"api": 2`, a plugin's `service` page answers the note editor. It sees only what it is asked about, never the note.

```json
"service": "service.html",
"suggesters": [{ "id": "dates", "title": "Dates", "trigger": "@" }],
"actions": [{ "id": "sort", "title": "Sort Column Ascending", "scope": "table", "key": "Mod-Shift-S" }],
"settings": [
  {
    "id": "format",
    "title": "Insert Dates As",
    "type": "select",
    "options": [{ "id": "iso", "title": "ISO Date" }, { "id": "long", "title": "Long Date" }],
    "default": "iso"
  }
],
"decorations": { "icons": { "on": ["note", "folder", "tag"] } }
```

| Field         | What it does                                                                                                                |
| ------------- | --------------------------------------------------------------------------------------------------------------------------- |
| `suggesters`  | Typing `trigger` (`@`, `!`, `;`, `~` or `:`) after a space opens a list of what the plugin suggests for the words after it. |
| `actions`     | Commands while the cursor is in a `table`, a `list` or text (`selection`); `key` is a default shortcut.                     |
| `settings`    | Shown under the plugin in **Settings → Plugins**, chosen on each device: `select` or `toggle`.                              |
| `decorations` | Lets people give an icon to notes, folders or tags. The app draws it; the plugin needs no `service`.                        |

In the service page:

| Call                               | What it does                                                                                                                                                           |
| ---------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `penmoss.editor.onSuggest(id, fn)` | `fn` gets `{ query, today, now, timeZone, settings }` and returns up to 12 `{ title, detail?, insert }`; `insert` is Markdown.                                         |
| `penmoss.editor.onAction(id, fn)`  | `fn` gets `{ today, now, timeZone, settings }` and the `table`, `list` or `selection` at the cursor, and returns a changed one. Throwing an `Error` shows its message. |
| `penmoss.settings.get()`           | The plugin's settings on this device.                                                                                                                                  |

| Scope       | It gets                                                                      | It may return                                                                                          |
| ----------- | ---------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| `table`     | `{ header, align, rows: [{ id, cells }], cursor: { row, column }, formula }` | `{ table }` with rows reordered or cells, `align` and `formula` (the `<!-- TBLFM: … -->` line) changed |
| `list`      | `{ items: [{ id, depth, text, checked }], cursor }`                          | `{ list: { items } }` reordered or re-nested, and `focus`: an item's id to zoom to, or `null`          |
| `selection` | `{ text }`, the words selected (empty at a bare cursor)                      | `{ selection: { text } }`, Markdown put in their place                                                 |

## Base layouts

A base layout draws, in its frame, each view of a [base](/docs/bases/) whose `type` is its own.

```json
"baseViews": [
  {
    "type": "timeline",
    "name": "Timeline",
    "icon": "calendar",
    "entry": "timeline.html",
    "options": [
      { "key": "start", "label": "Start", "type": "property" },
      { "key": "zoom", "label": "Zoom", "type": "number", "min": 1, "max": 10, "default": 3 }
    ]
  }
]
```

Each option is a row of **View Settings**, kept in the view under its `key`: `property`, `number` (`min`, `max`, `step`, `default`), `text` (`placeholder`), `toggle` (`default`) or `choice` (`choices` of `value` and `label`, `default`).

| Call or event          | What it does                                                                                                                                  |
| ---------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| `baseView.get`         | The view (`id`, `name`, `type`, `settings`), its `rows` (`id`, `title`, `values` by column), `groups`, `total`, and `embedded` and `readOnly` |
| `baseView.changed`     | An event with the same, when the notes or the view change                                                                                     |
| `baseView.openNote`    | Opens one of the view's notes: `{ id }`                                                                                                       |
| `baseView.setSettings` | Writes its own options' keys: `{ settings }`, `null` clearing one; refused in a note, where `readOnly` is true                                |

A `property` option's values are in each row's `values`, under the property's id, such as `note.place`.

## Agent tools

A tool is a JavaScript module whose default export takes the input and returns the agent's answer. It runs sealed off, with no network, files or timers, for at most 2 seconds and 64 MB.

```json
"tools": [
  {
    "name": "recolour_stamp",
    "description": "Gives a stamp another colour.",
    "module": "tools/recolour.js",
    "for": "block:stamp",
    "input": { "type": "object", "properties": { "colour": { "type": "string" } }, "required": ["colour"] },
    "writes": true
  }
]
```

| Field    | What it does                                                                                                 |
| -------- | ------------------------------------------------------------------------------------------------------------ |
| `for`    | `kind:<id>`, an item of that kind, or `block:<id>`, a block. Left out: the first kind, else the first block. |
| `input`  | The agent's arguments, as JSON Schema. The item or block it works on is added.                               |
| `writes` | It may change what it works on.                                                                              |

| Works on | It gets                                                         | A tool that `writes` returns                                    |
| -------- | --------------------------------------------------------------- | --------------------------------------------------------------- |
| An item  | `{ files, attachments, args }`: text files by path, other paths | `{ text, files }`, each path's new text, or `null` to remove it |
| A block  | `{ source, args }`                                              | `{ text, source }`                                              |

Any other answer is given to the agent as text or JSON.

## Publish it

[htxryan/penmoss-sample-plugin](https://github.com/htxryan/penmoss-sample-plugin) is a small one to start from.

**Install from GitHub…** takes the latest release's `penmoss-plugin.zip`, or else the repository's default branch, up to 20 MB, with `penmoss-plugin.json` at the top or in its one top folder. An update installs only from the repository the plugin came from. To try one without GitHub, put its folder in the notebook's [`.penmoss/plugins/`](/docs/reference/notebook-format/#the-penmoss-folder).
