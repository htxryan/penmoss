---
title: Repository Structure
description: What Penmoss writes in your repository, how notes are stored as markdown, and what it does with files it did not write.
---

## What is in the repository

A notebook lives at the top of its branch, or in the **Folder** you gave it. Penmoss writes only inside it.

```
notes/                       the notebook's folder (or the top of the repository)
├── Garden plan.md           a note
├── Projects/
│   ├── Release checklist.md a note in a folder
│   └── Launch site.page/    a page: a folder of its files
├── Journal/
│   └── 2026/
│       ├── 11/2026-11-07.md a daily note
│       └── Weekly/2026-W45.md a weekly note
├── attachments/
│   └── 3f2a…c9.png          pictures and files
└── .penmoss/                the notebook's history, folders and settings
```

## Notes are markdown

Each note is a `.md` file named after its title (prefixed with its [key](/docs/organise/#note-keys), such as `PEN-12 Garden plan.md`, or `PEN-12.md` when untitled), in the folder it is filed in. A note with no title or key is `Untitled.md`. Two notes whose names would collide get the end of their id added, such as `Meeting (7KQ2MXH).md`.

The file starts with frontmatter that Penmoss writes:

```yaml
---
id: 01JC4Z8Q6V3M2N7K5T1R9XWB4D
title: Garden plan
created: 2026-11-07T09:14:03-06:00
updated: 2026-11-07T10:02:41-06:00
description: Which beds get what, and when to sow them.
tags: [garden, home/outside]
---
```

- `key` sits right after `id` when the note has a key.
- `tags` lists the tags set on the note; tags written in the text, such as `#ideas`, stay in the text.
- `description` is there when the note has one ([AI Descriptions](/docs/ai-descriptions/)).
- Daily and weekly notes also have `type: daily` or `type: weekly`.
- A note's [properties](/docs/organise/#properties), such as `status: reading`, come after these, in the note's order.

Links between notes are written by file name, as `[[Garden plan]]`, or `[[File name|Title]]` when the file name differs from the title, so other markdown tools can follow them.

### Pages and other items

A [page](/docs/plugins/), or another plugin's item, is a folder named after its title with its kind's extension, such as `Launch site.page/`, holding its files. As with a note's `.md` file, editing them by hand does not change the item.

### Attachments

Pictures and files go in `attachments/`. Notes link to them by a relative path, such as `![Seedlings](../attachments/3f2a…c9.png)`.

## The `.penmoss` folder

The `.penmoss` folder holds the notebook itself: its history, folders, Trash, comments and settings. Leave it as it is, except `.penmoss/plugins/`, where the notebook's [plugins](/docs/plugins/#add-a-plugin-to-a-notebook) go.

## Files you did not write

- **Editing a note's `.md` file by hand does not change the note.** The next sync puts the file back as it was, and says so. Edit notes in Penmoss, with the CLI, or through an agent.
- **A copy of a note's file** (the same `id` in its frontmatter, somewhere else) is left alone and reported.
- **Other files** in the folder, such as a README or your own markdown, are never touched or deleted. Penmoss does not show them as notes.
- **Outside the notebook's folder**, in a code repository for example, Penmoss writes nothing.

## Commits

Each sync makes one commit, such as `Penmoss: 2 notes [skip ci]`, with your git identity (or the notebook's own commit name and email) and a trailer that names the writer:

```
Penmoss-Writer: 01JC4Z… (device "Penmoss for Mac")
```

An agent's commits say `(agent "Claude Code")`. `[skip ci]` keeps a code repository's CI from running for note changes.

## Notes in Trash

A note in Trash has no `.md` file until you restore it. **Delete for Good** removes the note from the notebook; the repository's git history still has it.
