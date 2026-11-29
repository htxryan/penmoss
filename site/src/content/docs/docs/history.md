---
title: History and Trash
description: See every version of a note and who made it, bring back an old one, undo one edit, and use Trash.
---

## Version history

**Version History** (⌘⌥⇧H, or the note panel's **History** tab) lists the note's versions by day, newest first. Each version's line shows:

- **who** made it: an icon for this Mac, your phone or an agent (✦); point at it for the name;
- **when**, and **what changed**, such as `Checked off "Call Sam"` or the headings it touched;
- how many lines it **added and removed**.

Each sync makes a version. The **Now** row at the top says whether the note has changes not yet synced; **Sync Now** there, or **Save a Version of This Note Now** in the command palette, makes one at once.

### See and undo a version

Select a version, or move with ↑ and ↓, to see its changes below the list. Under them:

| Button      | What it does                                                                                                                           |
| ----------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| **View**    | Shows that version beside the note as it is now ([below](#view-a-version-beside-now)).                                                 |
| **Restore** | Brings back the whole note as it was then, as a new change.                                                                            |
| **Revert**  | Undoes only that version's change, yours or an agent's, and keeps every edit since. It says so if a later edit changed the same lines. |
| **Copy**    | Copies the note's text as it was then.                                                                                                 |

Restore and Revert first ask for the [owner check](#the-owner-check). Moving a note to or out of Trash is undone in Trash, not by Revert.

On Android, **Version History** is in the note's ⋮ menu. Tap a version for its changes, the whole version, and **Restore**, **Revert** and **Copy**.

From a terminal: [`penmoss history`](/docs/reference/cli/#history).

### View a version beside now

**View** puts the version (left) beside the note as it is now (right), both read-only. Each side tints what the other lacks.

- **Show Diff** (the default) shows only the changed blocks; **Show Full File** shows everything.
- **Wrap Lines** turns line wrapping on or off.
- **×** or Esc returns to History.

## Trash

**Move to Trash**, in a note's ⋯ menu, moves it to its notebook's Trash, with **Undo** for a few seconds. Open Trash from the ⋯ menu on the notebook's row in the sidebar.

- **Notes** stay until you delete them for good. Each says when it was deleted and by which device or agent.
- **Folders** you delete stay 30 days, on the device that deleted them.
- **Restore** puts a note back in its folder, or at the top level if the folder has gone.
- **Delete for Good** removes the note's files from the notebook, after asking and the owner check. Git history still has it.

No agent, script or command can delete a note for good: only you, in the app.

## The owner check

Before an action that loses or rewrites what's in a notebook, the Mac asks for Touch ID or its password, and Android for your fingerprint, face or screen lock:

- **Restore** and **Revert** a version;
- **Delete for Good**;
- removing a notebook from the device.

In a [browser](/docs/browser/), signing in to your relay as its owner stands in for it.
