---
title: History and Trash
description: See every version of a note and who made it, bring back an old one, undo one edit, and use Trash.
---

## Version history

**Version History** (⌘⌥⇧H, or the note panel's **History** tab) lists the note's versions by day, newest first. Each version is a commit in your repository, and its line shows:

- **who** made it: an icon for this Mac, your phone or an agent (✦); point at it for the name;
- **when**, and **what changed**, such as `Checked off "Call Sam"` or the headings it touched;
- how many lines it **added and removed**. A version that changed no text is dimmed.

Each sync makes a version. The **Now** row at the top says whether the note has changes not yet synced; **Sync Now** there, or **Save a Version of This Note Now** in the command palette, makes one at once.

### See and undo a version

Select a version, or move with ↑ and ↓, to see its changes below the list, with line numbers. Drag the handle between them to share the room. Under the changes:

| Button      | What it does                                                                                                                           |
| ----------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| **View**    | Shows that version beside the note as it is now ([below](#view-a-version-beside-now)).                                                 |
| **Restore** | Brings back the whole note as it was then, as a new change. The versions after it stay in the history.                                 |
| **Revert**  | Undoes only that version's change, yours or an agent's, and keeps every edit since. It says so if a later edit changed the same lines. |
| **Copy**    | Copies the note's text as it was then.                                                                                                 |

Restore and Revert first ask for the [owner check](#the-owner-check). Moving a note to or out of Trash is undone in Trash, not by Revert.

On Android, **Version History** is the note panel's **History** tab, also in the note's ⋮ menu, with the same list. Tap a version for its own screen: its changes or the whole version, and **Restore**, **Revert** and **Copy**.

Every version is also in your repository's git history: read it with `git log` or [`penmoss history`](/docs/reference/cli/#history).

### View a version beside now

**View** puts the version (left) beside the note as it is now (right), both read-only, laid out as the note, scrolling together. Each side tints what the other lacks, which is what **Restore** would change. The left side is headed by the version's commit; click it to copy it.

- **Show Diff** (the default) shows only the changed blocks, with three blocks around each; click a row such as **⋯ 12 unchanged lines** to show it. **Show Full File** shows everything.
- **Wrap Lines** (on by default) wraps lines as the note does; off, each side scrolls sideways.
- **No Changes** shows when the version matches the note.
- Pick another version in History to compare it instead. **Restore**, **Revert** and **Copy** are at the top too.
- **×** or Esc returns to History.

View needs a window wide enough for two sides.

## Trash

**Move to Trash**, in a note's ⋯ menu, moves it to its notebook's Trash, with **Undo** for a few seconds. Open Trash from the ⋯ menu on the notebook's row in the sidebar.

- **Notes** stay until you delete them for good. Each says when it was deleted and by which device or agent.
- **Folders** you delete stay 30 days, on the device that deleted them.
- **Restore** puts a note back in its folder, or at the top level if the folder has gone.
- **Delete for Good** removes the note's files from the notebook, after asking and the owner check. Git history still has it.

No agent, script or command can delete a note for good: only you, in the app. If a Delete for Good waits long to sync, for example offline, the notebook's page in Settings asks you to confirm it again (**Confirm Delete for Good Again…**).

## The owner check

Before an action that loses or rewrites what's in a notebook, the Mac asks for Touch ID or its password, and Android for your fingerprint, face or screen lock:

- **Restore** and **Revert** a version;
- **Delete for Good**, and confirming it again;
- removing a notebook from the device;
- disconnecting an older agent copy with changes not yet pushed.

In a [browser](/docs/browser/), signing in to your relay as its owner stands in for it.
