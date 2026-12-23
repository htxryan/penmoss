---
title: MCP
description: The tools Penmoss's local MCP server gives an agent, with their arguments, and how search, edits and conflicts work.
---

`penmoss mcp` is a stdio MCP server for every notebook on your Mac with an agent copy; `penmoss mcp --notebook <name>` serves one. To connect an agent, see [Connect an agent](/docs/agents/connect/). Your [relay](/docs/agents/claude-ai/) offers the same tools to Claude on the web.

- **54 tools**, and more for each [plugin](#plugins) that's on. No prompts. Required arguments are marked \*.
- **MCP versions** 2024-11-05 to 2025-11-25.

## More than one notebook

Without `--notebook`, the server reaches every notebook at once, and each tool also takes `notebook`: the notebook's name as Penmoss shows it, or the 4 characters its short ids start with.

- **A note or folder id finds its notebook.** Tools that take an `id` or a folder id need no `notebook`. A `notebook` that doesn't match the id is refused.
- **Searches and lists cover every notebook.** `search_notes`, `list_recent`, `list_folder`, `list_tags`, `describe_tags`, `list_tasks`, `list_bases`, `list_key_conflicts`, `list_comment_threads` and `get_settings` give results from every notebook, and each result names its `notebook`. Pass `notebook` to look in one. A notebook that stays busy syncing for 5 seconds is left out and listed under `skipped`.
- **A new note, folder or daily note needs `notebook`** when there's more than one: `create_note`, `create_folder` and `create_base` without a `folderId`, `get_daily_note`, `set_settings`, `rename_tag`, `delete_tag`, and `set_folder_sort` for the top level. Without it, the server says which notebooks there are.
- **Moving or copying into another notebook.** `move_note`, `copy_note`, `move_folder` and `copy_folder` also take `toNotebook`, or a folder id of the other notebook. There it's a new note or folder with new ids, its pictures and files copied, and a move puts the original in Trash.
- **Semantic search covers every notebook** when it's on in Settings → Semantic Search; `coverage` says how far each notebook's index has got.
- **One channel for every notebook.** With `--channel`, the session is listed in every notebook, so **Send To…** offers it in each one. A thread arrives naming its notebook (`notebook`), and the agent's reply goes back to that notebook at once.

## Search and read

### search_notes

Searches the notebook. Arguments: `query`\*, `mode` (`hybrid`, `full-text` or `semantic`), `folderId`, `tag`, `updatedAfter`, `updatedBefore`, `limit` (1 to 50, 10 by default).

- **`hybrid`** (the default) finds notes by their words and by their meaning. Each result says how it was found (`foundBy`) and, when found by meaning, the heading of the passage that matched.
- **`full-text`** finds notes by their words.
- A `query` that is a note's id or short id (or its last 8 characters) finds that note first.
- **`semantic`** finds notes by meaning alone.

Meaning needs the model on this Mac, and **Settings → Semantic Search** on when the server starts (or `penmoss models fetch`). Without it, `hybrid` searches words only and says so, and `semantic` is refused with `semantic_unavailable`.

### Note ids

- A tool's `id` is a note's 26-character id, its short id (such as `K7QD-9HTF2CXA`), or its [key](/docs/organise/#note-keys) (such as `PEN-12`), in any case ([Point an agent at a note](/docs/agents/#point-an-agent-at-a-note)). A duplicate key returns `ambiguous_key` with the matching ids.
- `search_notes`, `list_recent` and `list_folder` give each note's `shortId` beside its `id`.
- Without `--notebook`, a short id finds its notebook. With it, a short id from another notebook is refused.

### Reading

| Tool                 | What it does                                                                                                                                                           | Arguments                                                                                                  |
| -------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| `read_note`          | The note's title, tags, properties, headings, body, `baseVersion` and `updatedAt`, in parts of about 60 KB                                                             | `id`\*, `heading`, `offset`, `asOf`                                                                        |
| `read_attachment`    | A picture the note links to, as an image (PNG, JPEG, GIF or WebP), scaled down past 2576 pixels or 3.75 megapixels; a text file's text; any other file's type and size | `id`\*, `path`\* (as the note's markdown has it), `region` (a part at full size, in percent)               |
| `list_folder`        | A folder's folders and notes, in the app's order                                                                                                                       | `folderId` or `path`                                                                                       |
| `list_tags`          | Every tag with its count and description, or the notes with one tag                                                                                                    | `tag`                                                                                                      |
| `describe_tags`      | What tags mean: each tag's description, count and its parents' descriptions                                                                                            | `tags` (a parent includes its nested tags)                                                                 |
| `get_backlinks`      | The notes that link to this one, and those that mention it                                                                                                             | `id`\*                                                                                                     |
| `list_recent`        | Notes, newest first, with daily and weekly notes marked                                                                                                                | `limit` (1 to 100, 20 by default)                                                                          |
| `list_key_conflicts` | Duplicate note keys across live notes, with each colliding note's id and title                                                                                         |                                                                                                            |
| `list_templates`     | The notebook's [templates](/docs/templates/) and the questions each asks                                                                                               |                                                                                                            |
| `random_note`        | A note picked at random                                                                                                                                                | `folderId`, `tag`                                                                                          |
| `list_tasks`         | Checklist items and checkbox symbols across live notes, grouped by note recency or, with `sort` `due`, the soonest due first                                           | `status` (`open`, `completed` or `all`), `folderId`, `query`, `sort` (`recent` or `due`), `dueBy`, `limit` |
| `get_daily_note`     | Today's note (or a date's, or the week's), made from the template if needed                                                                                            | `date`, `period` (`daily` or `weekly`)                                                                     |

### Note descriptions

- `search_notes`, `list_recent`, `list_folder` and `get_backlinks` give each note's [`description`](/docs/ai-descriptions/) when it has one.
- `read_note` gives the note's own, and `links`: each note it links to (up to 50) with its `id`, `title` and `description`.
- An AI description written before the note's last change is left out until AI Descriptions writes it again.
- `set_properties` with `description` sets one, or clears it when empty; it counts as written by you.

### What tags mean

`describe_tags` gives each tag's [description](/docs/organise/#the-tags-page) (`null` if none), how many `notes` have it or a tag inside it, and its parents' descriptions (`ancestors`, outermost first).

- With no `tags`, it gives every tag; with `tags`, those and the tags nested in each.
- Agents read tag descriptions but can't change them.

## Write

| Tool             | What it does                                                                                                                                    | Arguments                                                                                     |
| ---------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------- |
| `create_note`    | Makes a note, from a template with `template` (`answers` fills its questions). The same call within 10 minutes returns the same note            | `title`, `markdown`, `tags`, `properties`, `folderId`, `template`, `key`, `idempotencyKey`    |
| `append_to_note` | Adds markdown at the end, or at the end of a section                                                                                            | `id`\*, `markdown`\*, `heading`, `baseVersion`                                                |
| `update_section` | Replaces, or adds to, the section under a heading                                                                                               | `id`\*, `heading`\*, `markdown`\*, `baseVersion`\*, `mode` (`replace`, `prepend` or `append`) |
| `replace_text`   | Finds and replaces text; with no `scope`, markdown such as `[[links]]` in `find` matches too                                                    | `id`\*, `find`\*, `replace`\*, `baseVersion`, `all`, `scope` (`text` or `markdown`)           |
| `toggle_task`    | Toggles a checklist item or checkbox symbol in place without rewriting surrounding text                                                         | `id`\*, `index`\*, `checked`, `expectedText`                                                  |
| `set_task_due`   | Sets a task's [due date](/docs/editor/#due-dates), or removes it with `due` `null`                                                              | `id`\*, `index`\*, `due`\*, `expectedText`                                                    |
| `set_properties` | Changes the title, the tags, the description or the note's properties (`null` removes one); a Select value that isn't an option yet becomes one | `id`\*, `title`, `tags`, `description`, `properties`, `baseVersion`                           |
| `set_note_key`   | Sets, clears (`null`), or reassigns (`reassign: true`) a note's key                                                                             | `id`\*, `key`, `reassign`                                                                     |
| `tag_note`       | Adds and removes tags                                                                                                                           | `id`\*, `add`, `remove`, `baseVersion`                                                        |
| `rename_tag`     | Renames a tag in every note, or merges it into another                                                                                          | `from`\*, `to`\*, `merge`                                                                     |
| `delete_tag`     | Deletes a tag, and the tags inside it, from every note                                                                                          | `tag`\*                                                                                       |
| `move_note`      | Moves a note to a folder, or the top level (`null`)                                                                                             | `id`\*, `folderId`\*                                                                          |
| `copy_note`      | Copies a note to a folder, or the top level, under a new id                                                                                     | `id`\*, `folderId`, `tags` (`false` leaves its tags behind)                                   |
| `duplicate_note` | Copies a note just after itself, titled "(copy)"                                                                                                | `id`\*                                                                                        |
| `merge_notes`    | Merges a note into another, relinks it and puts it in Trash                                                                                     | `id`\*, `into`\*, `place` (`end` or `start`)                                                  |
| `trash_note`     | Moves a note to Trash                                                                                                                           | `id`\*                                                                                        |
| `restore_note`   | Takes a note out of Trash                                                                                                                       | `id`\*                                                                                        |
| `attach_file`    | Adds a file of at most 50 MB, sent as base64                                                                                                    | `id`\*, `name`\*, `data`\*, `alt`, `heading`                                                  |

### Edits and conflicts

1. `read_note`, `search_notes`, `list_recent` and `list_folder` give a `baseVersion`; pass it to an edit. `replace_text` needs none when `find` occurs once.
2. The edit goes ahead only if that part of the note is as it was read. Otherwise nothing changes, and the result shows the text as it was and as it is now.
3. Read the note again and redo the edit on the new text; never resend the old edit.

## Folders

`folderId` is a place: the folder a note or folder is in or goes to, or the one `list_folder` and `set_folder_sort` look at (`null` for the top level). A tool that changes a folder itself names it `id`, as the note tools do.

| Tool                  | What it does                                              | Arguments                                                    |
| --------------------- | --------------------------------------------------------- | ------------------------------------------------------------ |
| `create_folder`       | Makes a folder                                            | `name`\*, `folderId`, `folderPath`                           |
| `rename_folder`       | Renames a folder                                          | `id`\*, `name`\*, `expectedName`                             |
| `move_folder`         | Moves a folder, or reorders it                            | `id`\*, `folderId`, `expectedFolderId`, `before`, `after`    |
| `copy_folder`         | Copies a folder and everything in it                      | `id`\*, `folderId`, `tags`                                   |
| `set_folder_sort`     | Sets a folder's sort order                                | `folderId`\*, `sortMode`\* (`manual`, `alpha` or `modified`) |
| `set_folder_keys`     | Configures a folder's key counter                         | `folderId`\*, `prefix`\*, `floor`, `inherit`                 |
| `migrate_folder_keys` | Previews or extracts `<PREFIX>-<number>` keys from titles | `folderId`\*, `prefix`, `apply`                              |
| `delete_folder`       | Moves a folder to Trash; its notes move up to its parent  | `id`\*                                                       |

## History

| Tool              | What it does                                                            | Arguments                                              |
| ----------------- | ----------------------------------------------------------------------- | ------------------------------------------------------ |
| `get_history`     | The note's versions, or one version's markdown and the lines it changed | `id`\*, `versionId`, `limit` (1 to 100, 20 by default) |
| `save_version`    | Saves a version now: a commit, pushed with the next sync                | `id`\*                                                 |
| `restore_version` | Brings back a version's content as a new change                         | `id`\*, `versionId`\*                                  |
| `revert_edit`     | Undoes what one version changed, keeping later edits                    | `id`\*, `versionId`\*                                  |

## Settings

| Tool                  | What it does                                                                                                                                                                               | Arguments                                |
| --------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------- |
| `get_settings`        | The notebook's `timeZone`, `template.daily` and `template.weekly`                                                                                                                          |                                          |
| `set_settings`        | Changes them                                                                                                                                                                               | `set`\*, `base`                          |
| `get_property_schema` | Each property's type for the whole notebook, and each Select's and Multi-select's options with how many notes have each                                                                    |                                          |
| `list_properties`     | Every property, with its type, how many notes have it and a Select's options                                                                                                               |                                          |
| `rename_property`     | Renames a property in every note, Trash too, and in every base that uses it; where a note has both names, equal values and lists merge and a different value keeps the new name's (`kept`) | `from`\*, `to`\*                         |
| `delete_property`     | Removes a property and its value from every note, Trash too                                                                                                                                | `name`\*                                 |
| `set_property_schema` | Sets a property's type (`null` for none). `options` replaces a Select's or Multi-select's options; one left out is cleared from its notes, and `renames` (old to new) renames one in them  | `name`\*, `type`\*, `options`, `renames` |

## Bases

A [base](/docs/bases/) is kept as an Obsidian `.base` file. Views go by name, unique in the base.

| Tool          | What it does                                                                                                                       | Arguments                                    |
| ------------- | ---------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------- |
| `list_bases`  | The bases, with their folders and views                                                                                            | `folderId`                                   |
| `read_base`   | The whole base as `.base` YAML, or as JSON                                                                                         | `id`\*, `format` (`yaml` or `json`)          |
| `query_base`  | One view's notes with every column's value, its groups and summaries                                                               | `id`\*, `view`, `offset`, `limit` (1 to 500) |
| `create_base` | Makes a base: one Table of the folder's notes, or exactly the `yaml` given                                                         | `folderId`, `title`, `yaml`                  |
| `update_base` | Replaces it with `yaml`, applies `changes` in order (`addView`, `setView`, `setFilter`, `setFormula`…), or renames it; all or none | `id`\*, `title`, `yaml`, `changes`           |

## Comments

| Tool                      | What it does                                                              | Arguments                                                |
| ------------------------- | ------------------------------------------------------------------------- | -------------------------------------------------------- |
| `list_comment_threads`    | A note's threads, or with `sentToMe: true` the threads sent to this agent | `id`, `status` (`open`, `resolved` or `all`), `sentToMe` |
| `read_comment_thread`     | One thread; a thread sent to this agent is marked seen                    | `id`\*, `threadId`\*                                     |
| `create_comment_thread`   | Starts a thread on a quoted passage, or the whole note                    | `id`\*, `body`\*, `quote`, `occurrence`                  |
| `reply_to_comment_thread` | Replies; a thread sent to this agent is marked replied                    | `id`\*, `threadId`\*, `body`\*                           |
| `resolve_comment_thread`  | Resolves a thread                                                         | `id`\*, `threadId`\*                                     |

With `--channel`, the server is also a Claude Code channel: a thread you send to the session arrives in it as a message with the quoted passage, the note's title and the thread's ids. See [Send a thread to an agent](/docs/comments/#send-a-thread-to-an-agent).

## Plugins

Each [plugin](/docs/plugins/) that's on adds tools for what it adds, named after it: a kind of item gets `create_page`, `read_page`, `write_page_file`, `write_page_files` (several files, all or none), `edit_page_file`, `delete_page_file`, `rename_page_file`, `read_page_data` and `write_page_data`; a kind of block gets `create_…`, `read_…` and `update_…`, such as `create_excalidraw`.

A plugin may add tools of its own, such as `check_page`. On a Mac, `preview_page` runs a page out of sight (including React/JSX and saved data, in `light` or `dark` theme) and returns a screenshot with its script errors; it fetches nothing from outside the page.

- `list_plugins` says what plugins add, with each one's tools and its guide to making one well.
- A block an agent makes or changes shows a placeholder picture until Penmoss on your Mac or phone opens the note and redraws it.

## Syncing

- Every reading tool takes `pull`: `true` pulls first. Agents are asked to pass it on the first call of each turn.
- A call after two quiet minutes pulls first. A note it doesn't have pulls once more; with `asOf`, it waits up to 15 seconds for that version, then says the note hasn't arrived.
- `search_notes` and `list_recent` say when each notebook last pulled (`pulled`).
- With `--channel`, it checks the repository every 10 seconds and pushes its own writes at once.
