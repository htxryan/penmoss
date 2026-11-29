---
title: History and Trash
description: See every version of a note and who made it, bring back an old one, undo one edit, and use Trash.
---

## Version history

**Version History** (⌘⌥⇧H, or the note panel's **History** tab; the ⋮ menu on Android) lists the note's versions, newest first, each with who made it: this Mac, your phone or an agent (✦). Each sync makes a version; **Sync Now** makes one at once.

Select a version to see its changes, then:

| Button      | What it does                                                                        |
| ----------- | ----------------------------------------------------------------------------------- |
| **Restore** | Brings back the whole note as it was then, as a new change.                         |
| **Revert**  | Undoes only that version's change, yours or an agent's, and keeps every edit since. |
| **View**    | Shows that version beside the note as it is now.                                    |

Restore and Revert first ask for the [owner check](#the-owner-check). From a terminal: [`penmoss history`](/docs/reference/cli/#history).

## Trash

**Move to Trash**, in a note's ⋯ menu, moves it to its notebook's Trash. Open Trash from the ⋯ menu on the notebook's row in the sidebar.

- **Notes** stay until you delete them for good; **folders** stay 30 days, on the device that deleted them.
- **Restore** puts a note back in its folder, or at the top level if the folder has gone.
- **Delete for Good** removes the note from the notebook; git history still has it. No agent, script or command can do this: only you, in the app.

## The owner check

Before an action that loses or rewrites what's in a notebook, the Mac asks for Touch ID or its password, and Android for your fingerprint, face or screen lock:

- **Restore** and **Revert** a version;
- **Delete for Good**;
- removing a notebook from the device.

In a [browser](/docs/browser/), signing in to your relay as its owner stands in for it.
