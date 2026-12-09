---
title: Build a Plug-In
description: A plug-in's manifest, the files it runs from, and the calls and events its frames have.
---

A plug-in is a folder: a `penmoss-plugin.json` and the web files it shows. To try one, [add it to a notebook](/docs/plugins/#add-a-plug-in-to-a-notebook).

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
      "new": { "title": "New Card…" }
    }
  ],
  "commands": [{ "id": "shuffle", "title": "Shuffle Cards", "when": "kind:card" }],
  "panels": [{ "id": "outline", "title": "Outline", "view": "outline.html" }],
  "permissions": ["comments"],
  "network": ["api.example.com"]
}
```

| Field         | What it does                                                                                              |
| ------------- | --------------------------------------------------------------------------------------------------------- |
| `kinds`       | Each kind of item it adds. `viewer` is the file that shows one; `new` adds **New Card…** to the menus.    |
| `commands`    | Shown in the command palette while one of its frames is open; `when: "kind:card"` limits it to that kind. |
| `panels`      | Tabs in the side panel of its own items.                                                                  |
| `permissions` | `comments`, and `contentFrames` to show the item's own files in a frame of their own (`frames.page`).     |
| `network`     | The only hosts its frames can load from or send to.                                                       |

## Its frames

Each viewer and panel runs in a frame sealed off from Penmoss: no cookies, storage or pages of the app's, and no network beyond `network`. Relative paths in HTML, CSS, module imports, `fetch`, `XMLHttpRequest` and workers reach the plug-in's own files. A path a script builds and sets on an element (`img.src = name + '.png'`) doesn't: use `fetch` and a blob URL.

## `window.penmoss`

`penmoss.call(method, params)` returns a promise; `penmoss.on(event, listener)` listens. `penmoss.context.item` is the item opened, and `penmoss.theme` its colours (also set as `--pm-*` CSS variables).

| Call                                                                   | What it does                                                     |
| ---------------------------------------------------------------------- | ---------------------------------------------------------------- |
| `item.files.list`                                                      | The item's files: `path`, and `kind` (`text` or `attachment`).   |
| `item.files.read` `{ path }`                                           | A text file's contents.                                          |
| `item.files.write` `{ path, text }`                                    | Writes a text file.                                              |
| `item.files.delete`, `item.files.rename`                               | `{ path }`; `{ from, to }`.                                      |
| `storage.get`, `storage.set` `{ value }`                               | Its own data, kept in the item as `penmoss-data.json`.           |
| `comments.list`                                                        | The item's comment threads. Needs `comments`.                    |
| `comments.compose`, `comments.reveal`                                  | Opens Comments to write one, or to show `{ thread }`.            |
| `frames.page`                                                          | A frame URL showing the item's own files. Needs `contentFrames`. |
| `ui.toast` `{ text }`, `ui.openNote` `{ id }`, `ui.openLink` `{ url }` | What they say.                                                   |

| Event         | When                                          |
| ------------- | --------------------------------------------- |
| `item.update` | Someone else changed the item (a Yjs update). |
| `item.meta`   | The item was renamed: `{ title }`.            |
| `comments`    | Its threads changed.                          |
| `command`     | One of its commands ran: `{ id }`.            |
| `theme`       | The app's theme changed.                      |

A refused call rejects with an error whose `code` is `not_allowed` and whose message names the permission it needs.
