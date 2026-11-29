---
title: Send feedback
description: Report a bug or ask for a feature from inside Penmoss, with screenshots, and see exactly what the report holds.
---

**Send Feedback** files your report as an issue on [Penmoss's GitHub repository](https://github.com/htxryan/penmoss/issues), with your own GitHub account. It never includes the text of your notes.

- **On the Mac:** **Help → Send Feedback**, the button at the foot of the sidebar, or the command palette.
- **On Android:** **Send Feedback** in the **☰** menu, or in **Settings → GitHub**.

It files with the first GitHub account in **Settings → GitHub**; sign in there first. With several accounts, **Use for Send Feedback** picks another ([Several GitHub accounts](/docs/git/#several-github-accounts)). Without one, a report waits until you sign in.

## What the context holds

Besides what you write and up to six screenshots, a report holds **Captured Context**: facts about the app, never your notes' text. Untick any group to leave it out.

1. **App:** which app, its version, the system, the window and the theme.
2. **Where you are:** the screen, the open panel and the sidebar's state.
3. **Sync:** online or not, and the notebook's sync state.
4. **This note**, if one is open: its dates, counts (words, links, attachments) and sync state; never its title, folder, tags or text.
5. **Recent errors:** the app's last errors, with tokens, emails, names and quoted text removed.

## Anonymised logs

The Mac and Android apps keep a log on the device of starts, windows, syncs, update checks and errors. Each line has tokens, email addresses, repositories, your GitHub login, notebooks, paths, ids and quoted text replaced, such as `‹token›` or `‹repo-1›`. Before a report goes, note titles and folder, tag and attachment names are replaced too.

A bug report attaches the last 24 hours, at most 300 lines and 16 KB; change that in **Settings → Privacy → Advanced**. The log leaves the device only in a report, or when you take it: **Show Log File** on the Mac, **Share Log File** on Android.

## Offline

A report sent offline goes when the device is back online.
