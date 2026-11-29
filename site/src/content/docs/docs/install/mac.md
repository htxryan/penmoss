---
title: The Mac app
description: Install Penmoss on the Mac, with its tabs, note windows and Keep on Top.
---

Penmoss runs on macOS 12 or later, on Apple Silicon and Intel Macs.

## Download and install

1. Download [Penmoss.dmg](https://github.com/htxryan/penmoss/releases/latest/download/Penmoss.dmg) from the latest release on GitHub.
2. Open it and drag **Penmoss** to **Applications**.
3. Open Penmoss. If it asks to use the keychain item "Penmoss Safe Storage", choose **Always Allow**: it encrypts your git tokens.
4. Go on to [Your first notebook](/docs/first-notebook/).

## Tabs

- **⌘-click** a note or link (or middle-click) to open it in a new tab; **⌘⇧-click** opens it in front.
- **A note already open** in a tab switches to that tab rather than opening twice.
- **Pin Tab**, in a tab's right-click menu, keeps it at the start with its note.
- **Reopen Closed Tab** (⌘⇧T) brings back the last 20.

The other keys are in [Keyboard shortcuts](/docs/shortcuts/#tabs).

## Note windows

**Open in New Window** (⌘⌥O, or ⌥-click a note or link) gives a note a window of its own.

## Keep on top

**Keep on Top** keeps a window above other apps' windows, on every Space. Turn it on with the pin in the sidebar's header (or a note window's top bar), **View → Keep on Top**, or the command palette.

## Where it keeps things

| What                                         | Where                                                                                             |
| -------------------------------------------- | ------------------------------------------------------------------------------------------------- |
| Your notebooks, settings and tokens          | `~/Library/Application Support/Penmoss`; tokens are encrypted with the "Penmoss Safe Storage" key |
| Agent copies of your notebooks, search model | `~/.penmoss`, shared with the [`penmoss` command](/docs/reference/cli/)                           |

## Uninstall

Quit Penmoss and move it to the Trash. Your notes stay in your repositories. To remove this Mac's copies too, delete the two folders above.
