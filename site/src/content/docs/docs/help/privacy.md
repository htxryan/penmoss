---
title: Privacy and Security
description: Where your notes are, what leaves your device, how tokens are kept, and what protects your notes from mistakes and agents.
---

The full policy is the [privacy policy](/privacy).

## Where your notes are

- **On your devices**, in each app's own storage, so they open offline.
- **In your repository**, on the git host you chose, under its terms. Your notes are files there that your host can read: Penmoss does not encrypt them.
- **On your relay**, if you run one: a copy of each notebook you added, in your own Cloudflare account ([What the relay keeps](/docs/relay/#what-the-relay-keeps)).
- **In a browser**, in the tab, or kept in the browser if you chose **Keep Notebooks Here** ([Penmoss in a browser](/docs/browser/#open-it)).

No Penmoss server holds your notes, and there is no Penmoss account.

:::caution
Penmoss does not check who can read your repository. Keep it **private** to keep your notes private.
:::

## What leaves your device

- **Sync**, to the repositories you added, over HTTPS or SSH.
- **Send feedback**, only when you send it: an issue on Penmoss's GitHub repository, with what you wrote, the screenshots you chose and a description of the screen, never a note's text. See [Send feedback](/docs/help/feedback/).
- **Agents you connect**, and Claude through your relay, read and change your notebooks. Their providers handle what they read under their own terms. Penmoss never sends your notes to an AI service by itself.
- **The search model** is downloaded once from Hugging Face on the Mac. Semantic search then runs on your Mac; your notes are not sent anywhere.
- **Web pages you clip** with Quick Capture are downloaded, with their pictures, by your device (in the browser app, by the relay). The website sees its IP address; no cookies or sign-ins are sent. The browser extension reads a page only when you clip it, and fetches its pictures through your Mac or your relay.
- **Pictures from the web** in a note are downloaded from their websites, which see your IP address (on Android, **Settings → Storage** can turn this off).
- **Updates**: the Mac app asks GitHub for the newest build when it checks.
- **Usage data**, only if you choose **Share Usage Data**: the names of the commands, shortcuts, buttons, screens and settings you use, and the shape of your notes and how much you type, never the words, sent to Penmoss's own server. See [Usage data](#usage-data) below.
- **Logs**, only when you attach them to a bug report (or, on Android, share them with **Share Log File**), after names, paths, IDs and secrets are replaced.

The apps send no crash reports by themselves. This website, penmoss.app, counts page views with Cloudflare Web Analytics, which sets no cookies; that is separate from the apps' usage data. See the [privacy policy](/privacy).

## Usage data

The apps, the CLI and the MCP server keep a record of what you do in Penmoss, by name (`command note.new`, `screen settings.privacy`), on your device, at most 200,000 events for 7 days by default. It is sent to Penmoss's own server only if you choose **Share Usage Data**.

- **What it holds:** the commands, screens, buttons and settings you use; the window's size and layout; how far you scroll; and the shape of your notes and how much you type, never the words.
- **What it never holds:** anything you write or name. Notes and folders are named by keyed IDs that can't be turned back into them.
- **Your choices:** **Share Usage Data** on or off, **Reset My Analytics ID** (a new ID, and a new key for its keyed IDs) and **Delete My Shared Data**, in **Settings → Privacy**.

[Usage data](/docs/help/usage-data/) shows exactly what is recorded and how to read, limit or delete it.

## Tokens and sign-ins

- **On the Mac**, tokens for git and GitHub are encrypted with a key kept in the Keychain, and never shown again once saved.
- **On Android**, tokens and the commit signing key are encrypted with a key in the Android Keystore, and stay out of Android's backups.
- **The CLI** keeps tokens in the system keychain, or in `~/.penmoss/credentials.json` readable only by you.
- **Your relay** keeps its GitHub App's key, your GitHub sign-in and notebook tokens in its storage, encrypted at rest, and never shows them.
- **The browser extension** keeps its relay sign-in token in the browser's extension storage; sign it out remotely from **Settings → This Browser** in `/app`.

Use a token that can reach only the notebook's repository, such as a fine-grained GitHub token for that one repository.

## What protects your notes

- **History.** Every change is a commit, named after the device or agent that made it, and can be restored or reverted. See [History and Trash](/docs/history/).
- **The [owner check](/docs/history/#the-owner-check).** Actions that lose or rewrite notes ask for Touch ID, your password, fingerprint, face or screen lock first, on the device.
- **Your relay answers only you.** It lets in only the GitHub account it was set up for ([Who can reach your notebooks](/docs/relay/manage/#who-can-reach-your-notebooks)).
- **Only you delete for good.** No agent, script or command can delete a note for good.
- **Agents' edits are checked** against what they read, and each agent writes as itself. See [Safe edits](/docs/agents/#safe-edits).

## Reporting a security problem

Please report security problems privately, as the [security policy](https://github.com/htxryan/penmoss/security/policy) explains, not in a public issue.
