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
3. In **Send To…**, pick an agent session, then **Create Page**. The agent builds the page while you watch. Ask it for changes in a comment on the page, on lines you select in **Source**, or on an element you pick with **Comment on an Element**.

Leave **Describe It** empty to write the page yourself in **Source**. To start an agent session, see [Agents](/docs/agents/).

A page's `page.json` takes:

| Field         | What it does                                                          |
| ------------- | --------------------------------------------------------------------- |
| `entry`       | The file the page opens with, instead of `index.html`.                |
| `width`       | `"desktop"` lays the page out 1280 pixels wide, scaled to fit.        |
| `permissions` | Your notebook's data it reads: any of `"bases"`, `"notes"`, `"tags"`. |
| `network`     | The sites it reaches, such as `["api.open-meteo.com"]`.               |

The first time a page asks for `permissions` or `network`, Penmoss asks you to **Allow** or **Don't Allow** it. Your answer holds for that page on that device. To change it, choose **Page Permissions…** in the page's menu.

A page reads what it was allowed with:

| Call                                   | Gives                                             |
| -------------------------------------- | ------------------------------------------------- |
| `penmoss.bases.query(baseId, view?)`   | A base view's columns and rows.                   |
| `penmoss.bases.watch(baseId, onRows)`  | The same, again each time the rows change.        |
| `penmoss.notes.search(text)`           | Matching notes' ids, titles and excerpts.         |
| `penmoss.notes.read(noteId)`           | A note's title, tags and Markdown.                |
| `penmoss.tags.list()`                  | Every tag with its note count.                    |
| `penmoss.storage.set(value)`, `.get()` | The page's own data, kept in `penmoss-data.json`. |

A call for something not allowed fails with a `NotAllowed` error.

## Add a plug-in to a notebook

1. In **Settings → Plug-Ins**, choose **Install from GitHub…** and pick or paste a repository.
2. On each device, turn it on.

Penmoss takes the latest release's `penmoss-plugin.zip`, or else the repository's default branch, up to 20 MB. Its `penmoss-plugin.json` goes at the top, or in its one top folder. A plug-in with the same id as one you have installs only from that one's repository.

A plug-in's folder, with its `penmoss-plugin.json`, can also go straight into the notebook's `.penmoss/plugins/` folder.

## What a plug-in can reach

A plug-in runs sealed off from the rest of Penmoss. It reaches your other notes, their comments or the internet only if **Turn On…** listed it, and only on a device where you turned it on. An update runs at once wherever the plug-in is on, unless it asks to reach more: then it pauses until you turn it on again.
