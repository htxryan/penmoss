---
title: The Android app
description: Install Penmoss on an Android phone and check it, then find your way around Home, the menu, notes, background sync and launcher shortcuts.
---

Penmoss runs on Android 17 or later. It isn't in Google Play yet: you install the APK from GitHub yourself.

## Download and install

1. On the phone, download [Penmoss.apk](https://github.com/htxryan/penmoss/releases/latest/download/Penmoss.apk) from the latest release on GitHub.
2. Open the file. The first time, Android asks you to let your browser install apps: allow it, then open the file again.
3. If Google Play Protect says it doesn't know the developer, choose **Install anyway**.
4. Open **Penmoss** and choose **Get Started**: see [More devices](/docs/more-devices/#android) to open your notebook, or [Your first notebook](/docs/first-notebook/) to make one.

From a computer: `adb install Penmoss.apk`. To update it later, see [Updates](/docs/help/updates/#on-android).

### Check the download

To check the APK's signature, on a computer with the Android SDK:

```sh
apksigner verify --print-certs Penmoss.apk
```

Compare the SHA-256 digest it prints with a copy you trust. To check the file itself, download `SHA256SUMS.txt` from the release beside it and run `shasum -a 256 -c SHA256SUMS.txt --ignore-missing`.

## Find your way around

- **Home** is a notebook's notes list: its folders, then its notes, under a row of shortcuts (Search, Tags, Today, This Week, Journal, Graph, Commands and Capture). The bar at the top names the notebook, with its sync dot.
- **☰**, or a swipe from the left edge, opens the menu: **Quick Access**, **Recent Notes**, your **Notebooks**, **Trash**, **Settings** and **Send Feedback**.
- **Journal** (on Home) shows the month, with the days and weeks that have notes.
- **Long-press** a note for **Rename** and its other actions, or a folder for **New Note In…**, **Rename Folder**, **Move To…** and **Delete Folder…**.
- **A note's ⋮ menu** has **View Metadata**, **Comments**, **Version History**, **Local Graph**, **Markdown Source**, the copy commands, **Copy Agent Reference**, **Find in Note**, **Word Count**, **Pin to Quick Access**, **Move to Folder…** and **Move to Trash**.
- **The formatting bar** above the keyboard has every block and format: see [On a phone](/docs/editor/#on-a-phone). Select text for **Comment**, the copy commands and **Paste as Plain Text**.
- **A hardware keyboard** works with the [shortcuts](/docs/shortcuts/#on-android-windows-and-linux). Ctrl+K opens **Actions**, Android's command palette, in Search.

`penmoss://note/<id>` and `penmoss://capture` links open in the app, as on the Mac. A long press on the app icon offers **Quick Capture**, **New Note**, **Today's Note**, **Search Notes** and your two most recent notes.

## Syncing in the background

With the app closed, Android syncs your notebooks about every 15 minutes, and waits longer:

- while the battery is low or battery saver is on;
- on mobile data with Data Saver on (and a notebook set to **Wi-Fi Only** waits for Wi-Fi);

**Settings → All Notebooks → Background Sync** shows the last run and the next.

## Storage

**Settings → Storage** shows the space **Files and Pictures in Notes** and **Pictures from the Web** take, with **Clear…** for the web pictures. **Load Pictures from the Web** is **Always**, **On Wi-Fi** or **Never**: loading one lets its website see your phone's IP address. Files over 10 MB upload on Wi-Fi only.

## Uninstall

Uninstalling removes the phone's copies, tokens and signing key.
