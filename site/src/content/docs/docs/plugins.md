---
title: Pages and Plug-Ins
description: Pages, small web apps kept in your notebook, and plug-ins that add new kinds of items or blocks, each turned on on each device.
---

A plug-in adds a kind of item to your notebooks, or a kind of block to your notes. Two come with Penmoss:

- **Pages:** a page is a small web app, its HTML, CSS and JavaScript kept in your notebook as one item.
- **Excalidraw:** [drawings](/docs/editor/#drawings).

## Pages

1. Choose **New Page…** in a folder's menu.
2. In **Describe It**, say what the page should be, for example "a five-day weather forecast for Austin".
3. In **Send To…**, pick an agent session, then **Create Page**. The agent builds the page while you watch. Ask it for changes in a comment on the page.

Leave **Describe It** empty to write the page yourself in **Source**. To start an agent session, see [Agents](/docs/agents/).

A page's `page.json` takes:

| Field   | What it does                                                   |
| ------- | -------------------------------------------------------------- |
| `entry` | The file the page opens with, instead of `index.html`.         |
| `width` | `"desktop"` lays the page out 1280 pixels wide, scaled to fit. |

A page saves its own data with `await penmoss.storage.set(value)` and reads it back with `await penmoss.storage.get()`. It's kept in the page's `penmoss-data.json`, so it syncs with the notebook.

## Add a plug-in to a notebook

1. Put the plug-in's folder, with its `penmoss-plugin.json`, in the notebook's `.penmoss/plugins/` folder.
2. Commit and push it.
3. On each device, turn it on in **Settings → Plug-Ins**.

## What a plug-in can reach

A plug-in runs sealed off from the rest of Penmoss. It reaches your other notes, their comments or the internet only if **Turn On…** listed it, and only on a device where you turned it on. If an update asks to reach more, the plug-in pauses until you turn it on again.
