---
title: Use Penmoss in Claude
description: Let Claude on the web, the desktop app and your phone read and edit your Penmoss notebooks, through a relay you deploy to your own Cloudflare account in a few clicks.
---

This page shows you how to let Claude reach your notebooks from anywhere: claude.ai on the web, the Claude desktop app, and Claude on your phone. Claude can't run anything on your Mac from there, so it connects to a **relay**: a small server you deploy to your own Cloudflare account. The relay reads and writes your notebooks through their GitHub repositories, the same way your devices sync. Penmoss never sees your notes, and nothing runs on your Mac.

For agents on your Mac, such as Claude Code, use [Connect an agent](/docs/agents/connect/) instead.

You need:

- Notebooks that sync through GitHub ([More devices](/docs/more-devices/)).
- A free [Cloudflare](https://dash.cloudflare.com/sign-up) account.
- A Claude plan that allows custom connectors.

## Deploy your relay

1. Open [htxryan/penmoss-relay](https://github.com/htxryan/penmoss-relay) and press **Deploy to Cloudflare**.
2. Sign in to Cloudflare and connect your GitHub account when it asks. Cloudflare copies the relay into a repository of your own and deploys it from there.
3. Under the settings, **OWNER_GITHUB_LOGIN** starts as `your-github-login`. Replace all of it with your GitHub login, such as `octocat`. Only that account can set the relay up, sign in to it and connect Claude. Leave the other settings as they are.
4. Press **Deploy**. When it finishes, open the relay's address, which ends in `workers.dev`.

## Set it up

The relay's first page is **Set Up This Relay**.

1. Choose **Create GitHub App…**. GitHub opens with an App filled in for your relay, named for it. It asks to read and write your repositories' contents, and to make repositories, for Add Notebook's **Create New Repo**. Choose **Create GitHub App**, and you come back to the relay. An App made by any account other than the owner's is refused.
2. Choose **Install on GitHub…**, and pick the repositories that hold your notebooks.
3. Choose **Sign In with GitHub**, as the owner.

## Add your notebooks

On the relay's **Notebooks** page, choose **Add Notebook…** for each notebook Claude may use. It's the same Add Notebook as in Penmoss, step for step: **Create or Open Notebook**, then **Pick Repository** and the rest, as [adding a notebook](/docs/first-notebook/) describes. The relay lists the repositories your App is installed on, as Penmoss lists your GitHub sign-in's; once the notebook is set up, the Notebooks page opens.

Each notebook on the Notebooks page shows its name, where it is, and when it last synced, or what went wrong.

A repository in an organisation that won't allow your App: on GitHub, make a [fine-grained personal access token](https://github.com/settings/personal-access-tokens/new) for it, with **Contents: Read and write**. In Add Notebook, open the account menu above the repositories, choose **Manage GitHub Accounts…**, then **Use a Token Instead…**, and paste it. Its repositories are then one pick away in the same menu. The relay keeps the token; the Notebooks page shows only its last four characters, and **Replace Token…** gives a notebook a new one.

An App made before 27 November 2026 can't make repositories yet, so **Create New Repo** refuses. Give it permission once: on GitHub, open your App's settings, set **Administration** to **Read and write**, save, and accept the change where the App is installed.

**Remove…** stops Claude reaching a notebook. Its notes stay in the repository, and edits not yet pushed are pushed first.

## Connect Claude

1. On the **Notebooks** page, choose **Copy** beside **Connector Address**.
2. In Claude, open **Settings → Connectors → Add custom connector**. Name it Penmoss, paste the address as its URL, and choose **Add**.
3. Choose **Connect**. The relay shows what Claude is asking for: choose **Continue with GitHub**, and sign in as the owner. You come back to Claude.
4. In a conversation, turn the connector on under **+ → Connectors**.

The connector works in every Claude app you're signed in to. Ask, for example: "Search my Penmoss notes for the garden plan and add today's watering to it."

Claude's edits are committed to your notebook's repository, named **claude.ai** in History. They reach your devices the next time they sync.

## What Claude can do through the relay

Claude can search your notes by their words, read them, make and edit notes and folders, tag them, and use your daily journal, in every notebook you added. Each result names its notebook. It reads and answers your comments too, and **claude.ai** is in Penmoss's **Send To…**: see [Comments to agents](/docs/agents/comments/#to-claude-on-the-web-and-your-phone). Search by meaning works only on your Mac.

## Update your relay

Every page of the relay shows its version on the last line, such as **Penmoss Relay c8ab2a16 (26 Nov 2026)**. [htxryan/penmoss-relay](https://github.com/htxryan/penmoss-relay) shows the newest version in its README.

Your copy doesn't follow it by itself. To update:

1. Download [`index.js`](https://github.com/htxryan/penmoss-relay/raw/main/index.js) from htxryan/penmoss-relay.
2. In your copy on GitHub, choose **Add file → Upload files**, drop `index.js` in, and choose **Commit changes**.

Cloudflare deploys the new version in a minute or two, with the Penmoss app that goes with it. Your App, notebooks and connector stay as they are.

If your relay doesn't open the app at `/app` yet, it was made before the relay served it. Upload [`wrangler.jsonc`](https://github.com/htxryan/penmoss-relay/raw/main/wrangler.jsonc) and [`fetch-app.mjs`](https://github.com/htxryan/penmoss-relay/raw/main/fetch-app.mjs) with `index.js` that once.

## Your notes and keys

The relay runs on your Cloudflare account and talks only to GitHub and Claude. It keeps your App's key and any notebook tokens in its own storage on Cloudflare, encrypted at rest, and never shows them on a page. Only the owner can sign in, and it sends sign-ins only to claude.ai and claude.com.

To stop it, delete the Worker in Cloudflare's dashboard, and the App under your GitHub account's **Settings → Developer settings → GitHub Apps**.

## If something goes wrong

- **"This Relay Isn't Yours":** you signed in to GitHub as another account. Sign out of GitHub, then sign in as the owner you typed when you deployed.
- **The wrong owner:** the relay's first page shows its owner at the top right. To change it, open the Worker in Cloudflare's dashboard, choose **Settings → Variables and Secrets**, and edit **OWNER_GITHUB_LOGIN**.
- **"This Relay Isn't Set Up":** setup didn't finish. Open the relay's address and start again from **Create GitHub App…**.
- **A notebook says it can't reach its repository:** install the App on that repository, or give the notebook a token with **Replace Token…**.
- **"GitHub's limit on this relay's requests is used up":** GitHub allows each App only so many requests an hour. The relay reads a whole notebook in a few, but many notebooks added at once, or a very busy hour, can use them up. Wait the minutes it names, then try again (**Retry** if Add Notebook stopped).
- **Claude says the connector failed:** remove the connector in Claude and add it again with the address from the **Notebooks** page.
