---
title: Sync, offline and merging
description: How Penmoss syncs through your repository, works offline, merges edits from several devices, and what to do when sync stops.
---

Each device keeps a full copy of its notebooks and syncs it with a git pull and push to the notebook's repository, using its own [sign-in](/docs/git/). No Penmoss server is in between.

## When each device syncs

|                     | Pushes                                                | Pulls                                                                                        |
| ------------------- | ----------------------------------------------------- | -------------------------------------------------------------------------------------------- |
| Mac app             | 12 seconds after your edits settle                    | Every minute while open, and when you come back to it                                        |
| Android, app open   | 12 seconds after your edits settle                    | When you open the notebook, and every minute                                                 |
| Android, app closed | Soon after you leave the app                          | About every 15 minutes ([Background sync](/docs/install/android/#syncing-in-the-background)) |
| Agents on your Mac  | A minute after their edits settle, and when they stop | Every two minutes                                                                            |
| Your relay          | A few seconds after Claude's edits settle             | Before Claude reads or edits                                                                 |

- **Sync Now**, on the notebook's page in Settings or in the command palette, syncs at once.
- **Change the timing** on the notebook's **Sync** tab: **Push Changes** (12 seconds to 10 minutes) and **Pull Changes** (every minute to every hour).
- **The dot** by each notebook in the sidebar shows its state; its tooltip says **Synced**, **Offline**, **Pushing…** or why it stopped.
- **Quitting the Mac app** pushes what's waiting.

## Offline

Everything works offline: writing, search, capture and the history you already have. A device that loses its network says **Offline** and syncs when it's back.

## Merging

Edit the same note on two devices, both offline, and when they sync the note has both edits: no conflict copies, nothing to resolve. If both changed the same words, both versions are kept side by side for you to tidy.

## When sync stops

If the host refuses a push, the notebook shows **Sync Stopped** with the host's reason; click it for details.

| Reason                                          | Fix                                                                                                 |
| ----------------------------------------------- | --------------------------------------------------------------------------------------------------- |
| The token expired or was revoked                | Save a new one on the notebook's **Git** tab ([Tokens](/docs/git/#tokens))                          |
| GitHub refused your email (GH007)               | Use your GitHub no-reply address ([Your name and email](/docs/git/#your-name-and-email-on-commits)) |
| The branch is protected or needs signed commits | Allow pushes to it, or [sign commits](/docs/git/#signed-commits)                                    |
| The branch was deleted                          | Penmoss won't start it again by itself: make the branch, or remove and re-add the notebook          |
