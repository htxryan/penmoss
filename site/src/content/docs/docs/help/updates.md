---
title: Updates and the Alpha channel
description: How Penmoss updates on the Mac, on Android and in a browser, what's new in each version, and how to try Alpha builds.
---

| Channel    | What it is                                                                                                                                                                                                                                                         |
| ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **Stable** | Numbered releases, such as 0.2.0: what penmoss.app's Download buttons give you, and what these docs describe.                                                                                                                                                      |
| **Alpha**  | A build of every change merged into Penmoss: the newest features, and sometimes breakage. On the [alpha release](https://github.com/htxryan/penmoss/releases/tag/alpha) and each a prerelease on the [Releases page](https://github.com/htxryan/penmoss/releases). |

## On the Mac

Penmoss offers a newer build and installs it only when you choose **Install and Restart**. It always goes straight to the newest build.

| Setting or action (**Settings → Updates**) | What it does                                                                                       |
| ------------------------------------------ | -------------------------------------------------------------------------------------------------- |
| The card                                   | Your version, **Up to Date** or the build on offer, the channel, and the last check                |
| **Check Now**                              | Checks at once; so does **Penmoss → Check for Updates…**                                           |
| **Update Automatically**                   | Checks when Penmoss starts and every hour. Off by default                                          |
| **Update Channel**                         | **Stable** (the default) or **Alpha**                                                              |
| **Install and Restart**                    | Downloads the newest build and restarts into it. A notice at the foot of the sidebar offers it too |

To update by hand, download the newest [Penmoss.dmg](https://github.com/htxryan/penmoss/releases/latest/download/Penmoss.dmg) and replace the app ([The Mac app](/docs/install/mac/)). Your notebooks stay as they are.

### What's new

**What's New**, in **Settings → Updates**, lists each version's changes as **New**, **Improved** and **Fixed**: the build on offer, **In This Version**, and **Earlier Versions**. It opens by itself when an update is offered. After an update, a notice at the foot of the sidebar says **Updated to …** once, with **What's New**.

The notes come from GitHub and are kept, so they read offline. They are also on the [Releases page](https://github.com/htxryan/penmoss/releases) and in [Release notes](/docs/releases/).

## On Android

The Android app doesn't update itself. Download the newest [Penmoss.apk](https://github.com/htxryan/penmoss/releases/latest/download/Penmoss.apk) and open it: it installs over the app you have and keeps your notebooks. A copy from Google Play (internal testing, by invitation) updates through Google Play.

After an update, the app says so once; **Settings → What's New** shows each version's changes.

## In a browser

The [browser app](/docs/browser/) is the version your relay serves. [Update your relay](/docs/relay/manage/#update-your-relay) to update it. The foot of the relay's pages shows which version it runs.

## Trying Alpha

- **Mac:** set **Update Channel** to **Alpha**. Penmoss offers the newest Alpha build at once.
- **Android:** install `Penmoss.apk` from the [alpha release](https://github.com/htxryan/penmoss/releases/tag/alpha) over the app you have.

Both use the same notebooks. Penmoss never installs an older version, so going back to **Stable** leaves you on your Alpha build until a stable release is newer. If something breaks, please [tell us](/docs/help/feedback/).
