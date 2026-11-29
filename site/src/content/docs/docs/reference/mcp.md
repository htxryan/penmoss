---
title: MCP tools
description: The 35 tools Penmoss's local MCP server gives an agent, with their arguments, and how search, edits and conflicts work.
---

`penmoss mcp` is a stdio MCP server for every notebook on your Mac with an agent copy; `penmoss mcp --notebook <name>` serves one. To connect an agent, see [Connect an agent](/docs/agents/connect/). Your [relay](/docs/agents/claude-ai/) offers the same tools to Claude on the web.

- **35 tools**, no resources and no prompts. Required arguments are marked \*.
- **Instructions** tell the client how to use them: search first, pass `baseVersion` to edits, and read again after a conflict.
- **MCP versions** 2024-11-05 to 2025-11-25.

## More than one notebook

Without `--notebook`, the server reaches every notebook at once, and each tool also takes `notebook`: the notebook's name as Penmoss shows it, or the 4 characters its short ids start with.

- **A note or folder id finds its notebook.** Tools that take an `id` or a folder id need no `notebook`. A `notebook` that doesn't match the id is refused.
- **Searches and lists cover every notebook.** `search_notes`, `list_recent`, `list_folder`, `list_tags`, `describe_tags`, `list_comment_threads` and `get_settings` give results from every notebook, and each result names its `notebook`. Pass `notebook` to look in one. A notebook that stays busy syncing for 5 seconds is left out and listed under `skipped`.
- **A new note, folder or daily note needs `notebook`** when there's more than one: `create_note` without a `folderId`, `get_daily_note`, `create_folder` without a `parentId`, `set_settings`, `rename_tag`, and `set_folder_sort` for the top level. Without it, the server says which notebooks there are.
- **Nothing moves between notebooks.** Moving a note or folder into another notebook's folder is refused with `cross_notebook`. Make it in the other notebook and trash this one.
- **Each notebook syncs on its own.** It syncs when it's first used, pushes a minute after its edits settle, and is pulled every two minutes while it's in use. A notebook added while the server runs is served from the next call.
- **Semantic search covers every notebook** when it's on in Settings → Semantic Search. The model opens once for the whole server. While no other Penmoss process is indexing, the server indexes every notebook it serves, a little at a time, each in turn, and `coverage` says how far each notebook has got.
- **One channel for every notebook.** With `--channel`, the session is listed in every notebook, so **Send To…** offers it in each one. A thread arrives naming its notebook (`notebook`), and the agent's reply goes back to that notebook at once.

## Search and read

### search_notes

Searches the notebook. Arguments: `query`\*, `mode` (`hybrid`, `full-text` or `semantic`), `folderId`, `tag`, `updatedAfter`, `updatedBefore`, `limit` (1 to 50, 10 by default).

- **`hybrid`** (the default) finds notes by their words and by their meaning. Each result says how it was found (`foundBy`) and, when found by meaning, the heading of the passage that matched. While Penmoss is still reading the notes, results say how many notes meaning covers.
- **`full-text`** finds notes by their words.
- **`semantic`** finds notes by meaning alone.

Meaning needs the model on this Mac, and **Settings → Semantic Search** on when the server starts (or `penmoss models fetch`). Without it, `hybrid` searches words only and says so, and `semantic` is refused with `semantic_unavailable`.

### Note ids

- A tool's `id` is a note's 26-character id or its short id, such as `K7QD-9HTF2CXA`, in any case ([Point an agent at a note](/docs/agents/#point-an-agent-at-a-note)).
- `search_notes`, `list_recent` and `list_folder` give each note's `shortId` beside its `id`.
- Without `--notebook`, a short id finds its notebook. With it, a short id from another notebook is refused, with the command that reads it.

### Reading

| Tool             | What it does                                                                      | Arguments                                  |
| ---------------- | --------------------------------------------------------------------------------- | ------------------------------------------ |
| `read_note`      | The note's title, tags, headings, body and `baseVersion`, in parts of about 60 KB | `id`\*, `heading`, `offset`                |
| `list_folder`    | A folder's folders and notes, in the app's order                                  | `folderId` or `path`                       |
| `list_tags`      | Every tag with its count and description, or the notes with one tag               | `tag`                                      |
| `describe_tags`  | What tags mean: each tag's description, count and its parents' descriptions       | `tags` (a parent includes its nested tags) |
| `get_backlinks`  | The notes that link to this one, and those that mention it                        | `id`\*                                     |
| `list_recent`    | Notes, newest first, with daily and weekly notes marked                           | `limit` (1 to 100, 20 by default)          |
| `get_daily_note` | Today's note (or a date's, or the week's), made from the template if needed       | `date`, `period` (`daily` or `weekly`)     |

### Note descriptions

- `search_notes`, `list_recent`, `list_folder` and `get_backlinks` give each note's [`description`](/docs/ai-descriptions/) when it has one.
- `read_note` gives the note's own, and `links`: each note it links to (up to 50) with its `id`, `title` and `description`.
- `set_properties` with `description` sets one, or clears it when empty; it counts as written by you.

### What tags mean

`describe_tags` gives each tag's [description](/docs/organise/#the-tags-page) (`null` if none), how many `notes` have it or a tag inside it, and its parents' descriptions (`ancestors`, outermost first), so an agent reading `#project/penmoss` learns what `#project` means too.

- With no `tags`, it gives every tag; with `tags`, those and the tags nested in each.
- Agents read tag descriptions but can't change them.

## Write

| Tool             | What it does                                                        | Arguments                                                                                     |
| ---------------- | ------------------------------------------------------------------- | --------------------------------------------------------------------------------------------- |
| `create_note`    | Makes a note. The same call within 10 minutes returns the same note | `title`, `markdown`, `tags`, `folderId`, `idempotencyKey`                                     |
| `append_to_note` | Adds markdown at the end, or at the end of a section                | `id`\*, `markdown`\*, `heading`, `baseVersion`                                                |
| `update_section` | Replaces, or adds to, the section under a heading                   | `id`\*, `heading`\*, `markdown`\*, `baseVersion`\*, `mode` (`replace`, `prepend` or `append`) |
| `replace_text`   | Finds and replaces text                                             | `id`\*, `find`\*, `replace`\*, `baseVersion`\*, `all`, `scope` (`text` or `markdown`)         |
| `set_properties` | Changes the title, the tags or the description                      | `id`\*, `title`, `tags`, `description`, `baseVersion`                                         |
| `tag_note`       | Adds and removes tags                                               | `id`\*, `add`, `remove`, `baseVersion`                                                        |
| `rename_tag`     | Renames a tag in every note, or merges it into another              | `from`\*, `to`\*, `merge`                                                                     |
| `move_note`      | Moves a note to a folder, or the top level (`null`)                 | `id`\*, `folderId`\*                                                                          |
| `trash_note`     | Moves a note to Trash                                               | `id`\*                                                                                        |
| `restore_note`   | Takes a note out of Trash                                           | `id`\*                                                                                        |
| `attach_file`    | Adds a file of at most 50 MB, sent as base64                        | `id`\*, `name`\*, `data`\*, `alt`, `heading`                                                  |

### Edits and conflicts

1. `read_note` returns a `baseVersion`; pass it to an edit.
2. The edit goes ahead only if that part of the note is as it was read. Otherwise nothing changes, and the result shows the text as it was and as it is now.
3. Read the note again and redo the edit on the new text; never resend the old edit.

The server remembers the last 8 versions it read of each note.

### Notes from a newer Penmoss

A note can hold content only a newer Penmoss knows, such as a new kind of block.

- Reading it gives its text only, with a `notice`, and no headings to edit by.
- An edit to its body (`append_to_note`, `update_section`, `replace_text`, `attach_file`, `revert_edit`) is refused with `unsupported_content`. Its title and tags can still change.

## Folders

| Tool              | What it does                                             | Arguments                                                       |
| ----------------- | -------------------------------------------------------- | --------------------------------------------------------------- |
| `create_folder`   | Makes a folder                                           | `name`\*, `parentId`, `parentPath`                              |
| `rename_folder`   | Renames a folder                                         | `folderId`\*, `name`\*, `expectedName`                          |
| `move_folder`     | Moves a folder, or reorders it                           | `folderId`\*, `parentId`, `expectedParentId`, `before`, `after` |
| `set_folder_sort` | Sets a folder's sort order                               | `folderId`\*, `sortMode`\* (`manual`, `alpha` or `modified`)    |
| `delete_folder`   | Moves a folder to Trash; its notes move up to its parent | `folderId`\*                                                    |

## History

| Tool              | What it does                                                            | Arguments                                              |
| ----------------- | ----------------------------------------------------------------------- | ------------------------------------------------------ |
| `get_history`     | The note's versions, or one version's markdown and the lines it changed | `id`\*, `versionId`, `limit` (1 to 100, 20 by default) |
| `save_version`    | Saves a version now: a commit, pushed with the next sync                | `id`\*                                                 |
| `restore_version` | Brings back a version's content as a new change                         | `id`\*, `versionId`\*                                  |
| `revert_edit`     | Undoes what one version changed, keeping later edits                    | `id`\*, `versionId`\*                                  |

## Settings

| Tool           | What it does                                                      | Arguments       |
| -------------- | ----------------------------------------------------------------- | --------------- |
| `get_settings` | The notebook's `timeZone`, `template.daily` and `template.weekly` |                 |
| `set_settings` | Changes them                                                      | `set`\*, `base` |

## Comments

| Tool                      | What it does                                                              | Arguments                                                |
| ------------------------- | ------------------------------------------------------------------------- | -------------------------------------------------------- |
| `list_comment_threads`    | A note's threads, or with `sentToMe: true` the threads sent to this agent | `id`, `status` (`open`, `resolved` or `all`), `sentToMe` |
| `read_comment_thread`     | One thread; a thread sent to this agent is marked seen                    | `id`\*, `threadId`\*                                     |
| `create_comment_thread`   | Starts a thread on a quoted passage, or the whole note                    | `id`\*, `body`\*, `quote`, `occurrence`                  |
| `reply_to_comment_thread` | Replies; a thread sent to this agent is marked replied                    | `id`\*, `threadId`\*, `body`\*                           |
| `resolve_comment_thread`  | Resolves a thread                                                         | `id`\*, `threadId`\*                                     |

With `--channel`, the server is also a Claude Code channel: a thread you send to the session arrives in it as a message with the quoted passage, the note's title and the thread's ids. See [Send a thread to an agent](/docs/comments/#send-a-thread-to-an-agent).

## Syncing

- The server syncs when it starts, pushes a minute after edits settle, and pulls every two minutes.
- With `--channel`, it checks the repository every 10 seconds and pushes its own writes at once.
- When it stops with edits not pushed, it pushes them in the background.
