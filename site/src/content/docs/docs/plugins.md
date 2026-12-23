---
title: Pages and Plugins
description: Pages, small web apps kept in your notebook, and plugins that add new kinds of items or blocks, each turned on on each device.
---

## Pages

1. Turn on **Pages** in **Settings → Plugins**.
2. In a folder's menu, choose **New → Page…**.
3. In **Describe It**, say what the page should be, for example "a five-day weather forecast for Austin".
4. In **Send To…**, pick an [agent session](/docs/agents/), then **Create Page**.

To ask the agent for changes, write in the page's **Chat**, or comment on the page or on an element.

On the Mac, **Open In** in a page's ⋯ menu puts its files in a folder and opens it in Finder, VS Code or TextEdit. What you save there goes into the page, even while Penmoss is closed; if the page changed too, your copy is kept beside it as a hidden `.<name>.mine-…` file. **Launch Claude Code** opens a terminal in that folder running `claude`, which needs [Claude Code](https://claude.com/claude-code) installed.

A page's `page.json` takes:

| Field         | What it does                                                                       |
| ------------- | ---------------------------------------------------------------------------------- |
| `entry`       | The file the page opens with (`.html`, `.jsx` or `.tsx`), instead of `index.html`. |
| `width`       | `"desktop"` lays the page out 1280 pixels wide, scaled to fit.                     |
| `permissions` | What the page can reach: any of `"bases"`, `"notes"`, `"tags"`, `"chat"`.          |
| `network`     | The sites it reaches, such as `["api.open-meteo.com"]`.                            |

Your answer to a page's request for `permissions` or `network` holds for that page on that device. To change it, choose **Page Permissions…** in the page's menu.

A `.jsx` or `.tsx` entry (or `<script type="text/babel">`) runs React with Tailwind CSS, `lucide-react` icons and `recharts` charts offline, with no `network` entry.

A page saves its own data across devices and reads what it was allowed with:

| Call                                                        | Gives                                                                                                                                    |
| ----------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| `window.storage.get(key)`, `.set(key, val)`, `.delete(key)` | Saved key-value state (`list(prefix?)` lists keys; pass `true` for the shared bucket, or use `penmoss.storage` with `{ shared: true }`). |
| `penmoss.storage.collection(name)`                          | Structured records (`add`, `get`, `update`, `delete`, `list`) that merge field by field.                                                 |
| `penmoss.storage.onChange(fn)`                              | Runs whenever saved data changes, including sync from another device.                                                                    |
| `penmoss.chat.send(message)`, `.status()`                   | Sends a message to the page's **Chat** thread. Needs `"chat"`.                                                                           |
| `penmoss.bases.query(baseId, view?)`                        | A base view's columns and rows.                                                                                                          |
| `penmoss.bases.watch(baseId, onRows)`                       | The same, again each time the rows change.                                                                                               |
| `penmoss.notes.search(text)`                                | Matching notes' ids, titles and excerpts.                                                                                                |
| `penmoss.notes.read(noteId)`                                | A note's title, tags and Markdown.                                                                                                       |
| `penmoss.tags.list()`                                       | Every tag with its note count.                                                                                                           |

Choose **Page Data…** in the page's menu to inspect, export (JSON or CSV) or clear saved data. A call for something not allowed fails with a `NotAllowed` error.

## Plugins that come with Penmoss

Each is off until you turn it on in **Settings → Plugins**, on each device. Its settings are there too, and the notebook keeps them for every device. On the Mac their actions are in the command palette; on Android, in the format bar's **Block Actions** menu.

| Plugin                     | What it adds                                                                                                                                                                                                                                                                                                 |
| -------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **Natural Language Dates** | Type `@` and a day, like `@tomorrow` or `@next fri`, and pick the date; `@due friday` in a checklist item sets its [due date](/docs/editor/#due-dates). Also **Convert Selection to Date**, **Insert Today’s Date** and **Insert Current Time**. **Insert Dates As** picks a journal link, ISO or long date. |
| **Icons**                  | **Set Icon…** in a note's, folder's or tag's menu, with a **Colour**. The notebook keeps the icon, so your other devices show it too.                                                                                                                                                                        |
| **Advanced Tables**        | With the cursor in a table: **Sort Column Ascending**, **Sort Column Descending** and **Evaluate Formulas**, which fills cells from a `<!-- TBLFM: … -->` line under the table, as Obsidian's Advanced Tables writes.                                                                                        |
| **Outliner**               | In a list: **Move Item Up** and **Move Item Down** (⌘⇧↑ and ⌘⇧↓) take the items under it along. **Zoom In to Item** (⌘.) shows one item alone; **Zoom Out to Whole Note** (⌘⇧.) shows the rest again.                                                                                                        |
| **Templater**              | More in [templates](/docs/templates/#templater): where the cursor starts, questions to fill in and days counted from today.                                                                                                                                                                                  |
| **Mermaid**                | Draws a ` ```mermaid ` code block as its diagram.                                                                                                                                                                                                                                                            |
| **Token Count**            | **Token Count** in a note's **Metadata** tab: about how many tokens a language model reads for it.                                                                                                                                                                                                           |
| **Line Symbols**           | [Line symbols](/docs/editor/#line-symbols) and **Settings → Symbols**.                                                                                                                                                                                                                                       |
| **Note Keys**              | [Note keys](/docs/organise/#note-keys) on notes and folders, and key links such as `PEN-12`.                                                                                                                                                                                                                 |
| **Footnotes Tab**          | The **Footnotes** tab in the note's panel.                                                                                                                                                                                                                                                                   |
| **Hover Previews**         | Hold ⌘ (Ctrl elsewhere) over a link to see its note. Mac and browser only.                                                                                                                                                                                                                                   |
| **Saved Workspaces**       | **Save Workspace…** and **Open Workspace…**. Mac and browser only.                                                                                                                                                                                                                                           |
| **Homepage**               | **Set as Homepage** and **On Launch** in **Settings → Note**. Primary Notebook only.                                                                                                                                                                                                                         |
| **Dad Jokes**              | A joke where no note is open. Primary Notebook only.                                                                                                                                                                                                                                                         |

## Add a plugin to a notebook

1. In **Settings → Plugins**, choose **Install from GitHub…** and pick or paste a repository.
2. On each device, turn it on.

With several notebooks, **Same Plugins in Every Notebook** copies your primary notebook's plugins into the others, on the device where you turn it on.

## What a plugin can reach

A plugin runs sealed off from the rest of Penmoss. It reaches your other notes, their comments or the internet only if **Turn On…** listed it, and only on a device where you turned it on. An update runs at once wherever the plugin is on, unless it asks to reach more: then it pauses until you turn it on again.
