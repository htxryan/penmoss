---
title: Penmoss in a browser
description: Open your notebooks in any browser, on any computer or phone, from your own Penmoss relay.
---

This page shows you how to use Penmoss in a browser: on a computer that isn't yours, on Windows or Linux, or on an iPhone or iPad. Nothing is installed. Your [relay](/docs/agents/claude-ai/) serves the whole app, to you alone, and carries its git to GitHub, so your notes and keys stay between your browser, your relay and GitHub.

## Open it

1. Open your relay's address with `/app` after it, such as `https://penmoss-relay.you.workers.dev/app`.
2. Sign in with GitHub as the relay's owner.

The first time, Penmoss asks **Is This Your Computer?**:

- **My Computer** keeps your notebooks in this browser, so they open at once next time, and keeps you signed in for 30 days from your last visit.
- **Shared Computer** keeps nothing past the tab. Your notes are read again each time, every edit is pushed at once, and closing the tab signs you out (or 5 minutes without the page). If you close it while an edit is still on its way, the browser asks first.

The sidebar lists the notebooks your relay serves, the same ones Claude reaches. If it serves none yet, Penmoss offers **Add Notebook…**, which adds one to the relay.

## Add it to your home screen

Penmoss opens on its own, like an app, with the Moss Pen on your home screen. On a phone it has the phone's layout: the app bar, the drawer, the tabs sheet and the formatting bar above the keyboard.

- **iPhone and iPad:** open `/app` in Safari, tap **Share**, then **Add to Home Screen**.
- **Android:** open `/app` in Chrome, tap **⋮**, then **Add to Home Screen** (or **Install App**).
- **A computer:** in Chrome or Edge, click the install button at the end of the address bar.

It is the same page, so it needs the network as the browser does, and it stays signed in as the browser does.

## What works

The editor, folders and tags, daily and weekly notes, links and the graph, search by words, History and Trash, comments, attachments, themes and the rest of Settings work as they do in the Mac app.

- **Your edits sync through GitHub.** An edit here reaches your Mac at its next sync, and the Mac's reach the browser within a minute. History names this browser beside each change, such as "Chrome on Windows".
- **Notebooks are your relay's.** **Add Notebook…**, **Remove from This Relay…** and **Replace Token…** change the relay's list, the one its Notebooks page shows and Claude uses.
- **Push After and Pull Every** on a notebook's **Sync** tab are kept by this browser.

## This browser in Settings

**Settings → This Browser** shows the browser and your relay.

- **Keep Notebooks Here** is the answer to Is This Your Computer?. Turning it off asks first, pushes what isn't on GitHub yet, and forgets the notebooks here.
- **Sign Out…** asks first, pushes what isn't on GitHub yet, then forgets your notebooks in this browser and signs you out. They stay in their repositories and on your other devices.

## Usage data

A browser you keep your notebooks in asks **Share How You Use Penmoss?** on its first visit, as the Mac asks at the end of setting up, and Settings → Privacy works as on the Mac. Each such browser is an install of its own, with its own analytics ID.

- Its record is kept on your relay, in your own Cloudflare account, never in the browser. **Share Usage Data** has your relay send it to Penmoss's server, marked as from a browser, with its system (such as Windows) but not which browser it is.
- Global Privacy Control or Do Not Track in the browser keeps the record on your relay, as if you had chosen **Don't Share**.
- On a shared computer nothing is recorded, and nothing is asked.
- **Sign Out…** deletes this browser's record from your relay. What it already shared stays until **Delete My Shared Data**, so use that first if you want it gone.

A browser keeps no log file, so Privacy has no Logs row there. [Usage data](/docs/help/usage-data/) says what is recorded and what is never recorded.

## What needs the Mac

Search by meaning, AI Descriptions, Send Feedback, connecting agents and the `penmoss` command, updates, Quick Capture's hotkey and the menu bar icon are only in the [Mac app](/docs/install/mac/). A note's description you write yourself shows and syncs here too.

## Update the app

The app is the one your relay was built with: [update your relay](/docs/agents/claude-ai/#update-your-relay) and the browser gets the new app the next time it opens.
