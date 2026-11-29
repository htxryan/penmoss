---
title: More devices
description: Open a notebook you already have on another Mac, an Android phone, the command line or a browser.
---

Every device that can reach a notebook's repository can open it. Each keeps its own copy, works offline and syncs through the repository, and edits made on two devices at once are merged ([Sync](/docs/help/sync/)).

## Another Mac

1. [Install Penmoss](/docs/install/mac/) and open it.
2. Choose **Get Started**, then **Open an Existing Notebook** and **Continue**.
3. Penmoss lists your GitHub repositories with the notebooks in each. Choose **Open** beside yours, or **Paste a URL Instead** for another host.

With a notebook open already, use **Settings → All Notebooks → Add Notebook…** instead. Each Mac needs its own [git sign-in](/docs/git/#on-the-mac).

## Android

1. [Install Penmoss](/docs/install/android/) and open it.
2. Tap **Get Started**, choose **Open an Existing Notebook** and tap **Continue**.
3. Sign in to GitHub, or use a token ([Git sign-in](/docs/git/#on-android)).
4. Tap **Open** beside the notebook. Penmoss clones it and opens it after the first sync.

For another host, choose **Paste a URL**: its HTTPS address, a token, and under **More Options** the **Branch** and **Folder**.

## The command line

On a Mac with the app, [install the command](/docs/reference/cli/#install) and the app's notebooks are there already. Anywhere else:

```sh
penmoss notebook add https://github.com/you/notes.git --name notes
```

## A browser

With a [relay](/docs/relay/), any browser opens your notebooks, on a computer that isn't yours or an iPhone: see [Penmoss in a browser](/docs/browser/).

## What follows you

Your settings are kept in your [Primary Notebook](/docs/organise/#the-primary-notebook), so any device that opens it gets them. A few stay on each device or platform: see [Where settings are kept](/docs/reference/settings/#where-settings-are-kept).
