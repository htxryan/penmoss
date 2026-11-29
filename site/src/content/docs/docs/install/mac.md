---
title: The Mac app
description: Install Penmoss on the Mac, then find your way around its window, tabs, note windows, Keep on Top and the menu bar icon.
---

Penmoss runs on macOS 12 or later, on Apple Silicon and Intel Macs.

## Download and install

1. Download [Penmoss.dmg](https://github.com/htxryan/penmoss/releases/latest/download/Penmoss.dmg) from the latest release on GitHub.
2. Open it and drag **Penmoss** to **Applications**.
3. Open Penmoss. If it asks to use the keychain item "Penmoss Safe Storage", choose **Always Allow**: it encrypts your git tokens.
4. Go on to [Your first notebook](/docs/first-notebook/).

### Check the download

Each release lists every file's SHA-256 in `SHA256SUMS.txt`. Download it beside the dmg and run:

```sh
shasum -a 256 -c SHA256SUMS.txt --ignore-missing
```

It prints `Penmoss.dmg: OK` when the file matches.

## The window

The main window has three panes:

| Pane           | What it holds                                                                                                                                                                                                      |
| -------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| The sidebar    | Shortcuts (New Note, Search, Tags, Today, This Week, Graph, Commands), Quick Access, Recent Notes, your notebooks, the calendar and tags; Settings and Send Feedback at its foot. ⌘\\ folds it to a rail of icons. |
| The note       | The [tab strip](#tabs), the note, and the **status bar**: whether the note is **Saved Locally** or **Saved Remotely**, **Sync Now**, and its word count.                                                           |
| The note panel | Four tabs: **Metadata** (folder, dates, tags, frontmatter, [backlinks](/docs/links/#backlinks)), **Comments**, **History** and **Local Graph**. **Note Panel** at the end of the tab strip shows or hides it.      |

The note's other actions are in the ⋯ menu at the end of the tab strip. A notebook's row in the sidebar has **New Note**, **New Folder** and a ⋯ menu with **Rename…**, **Sort Order…** and **Trash**. To choose what the sidebar, status bar and tab strip show, see [Appearance and layout](/docs/themes/#layout).

## Tabs

| To                      | Do this                                                                                                          |
| ----------------------- | ---------------------------------------------------------------------------------------------------------------- |
| Open a note in this tab | Click it.                                                                                                        |
| Open it in a new tab    | ⌘-click it (or middle-click) in the sidebar, Search, a link, backlinks or the graph. ⌘⇧-click opens it in front. |
| Open a note you pick    | **New Tab…** (⌘T, or **+** after the last tab), then type to find it, or choose **New Note**.                    |
| Switch tabs             | Click one, ⌃Tab and ⇧⌃Tab, or ⌘1 to ⌘8 (⌘9 is the last).                                                         |
| Reorder tabs            | Drag a tab, or press ⌥← or ⌥→ on it.                                                                             |
| Close a tab             | Its **×**, a middle-click, or ⌘W. **Reopen Closed Tab** (⌘⇧T) brings back the last 20.                           |
| Keep a tab              | Right-click it and choose **Pin Tab**: it moves to the start and keeps its note.                                 |

A note already open in a tab switches to that tab rather than opening twice; **Duplicate Tab** opens a second. Right-click a tab for the rest: **Close Other Tabs**, **Close Tabs to the Right**, **Move to New Window**, **Pin to Quick Access** and **Reveal in Sidebar**.

In a window 700 points wide or narrower, the strip becomes a **Tabs** button.

## Note windows

**Open in New Window** (⌘⌥O, or ⌥-click a note or link) gives a note a window of its own, with Back and Forward (⌘[ and ⌘]) but no sidebar or tabs. Note windows don't reopen after you quit.

## Keep on top

**Keep on Top** keeps a window above other apps' windows, on every Space. Turn it on with the pin in the sidebar's header (or a note window's top bar), **View → Keep on Top**, or the command palette.

## The compact title bar

To use macOS's own title bar, turn off **Settings → Appearance → Compact Title Bar**.

## The menu bar icon

The Penmoss mark in the menu bar has **Quick Capture**, **Open Today's Journal**, your [Quick Access](/docs/organise/#quick-access) notes and **Open Penmoss**. Turn it off with **Settings → Quick Capture → Show in the Menu Bar**.

## Links into Penmoss

- `penmoss://note/<id>` opens a note from any app, by its id or [short id](/docs/agents/#point-an-agent-at-a-note). `penmoss open <note> --print` prints one.
- `penmoss://capture` opens [Quick capture](/docs/quick-capture/).

## Where it keeps things

| What                                         | Where                                                                                             |
| -------------------------------------------- | ------------------------------------------------------------------------------------------------- |
| Your notebooks, settings and tokens          | `~/Library/Application Support/Penmoss`; tokens are encrypted with the "Penmoss Safe Storage" key |
| Agent copies of your notebooks, search model | `~/.penmoss`, shared with the [`penmoss` command](/docs/reference/cli/)                           |

## Uninstall

Quit Penmoss and move it to the Trash. Your notes stay in your repositories. To remove this Mac's copies too, delete the two folders above.
