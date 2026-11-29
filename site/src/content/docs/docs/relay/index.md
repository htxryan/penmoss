---
title: Set up your relay
description: Deploy your own Penmoss relay to Cloudflare, so Claude and any browser can reach your notebooks.
---

A **relay** is a small server you run on your own Cloudflare account. It reads and writes your notebooks through their GitHub repositories, as your devices do, and gives you two things:

- **Claude anywhere:** claude.ai, the Claude desktop app and Claude on your phone reach your notebooks through a connector. See [Use Penmoss in Claude](/docs/agents/claude-ai/).
- **Penmoss in any browser:** the whole app at `/app`, on a Windows or Linux computer, an iPhone or a computer that isn't yours. See [Penmoss in a browser](/docs/browser/).

A relay has one owner, your GitHub account, and only that account can use it. Penmoss never sees your notes.

You don't need a relay for agents on your Mac, such as Claude Code: they use the [local MCP server](/docs/agents/connect/).

## Before you start

- Notebooks that sync through GitHub ([Your first notebook](/docs/first-notebook/)).
- A [Cloudflare account](https://dash.cloudflare.com/sign-up). The free plan is enough.
- For Claude, a Claude plan that allows custom connectors.

## 1. Deploy it

1. Open [htxryan/penmoss-relay](https://github.com/htxryan/penmoss-relay) and choose **Deploy to Cloudflare**.
2. Sign in to Cloudflare, and connect your GitHub account when it asks. Cloudflare copies the relay into a new repository on your account and deploys it from there.
3. Fill in the settings:

   | Setting                  | Set it to                                                                                                                    |
   | ------------------------ | ---------------------------------------------------------------------------------------------------------------------------- |
   | `OWNER_GITHUB_LOGIN`     | Your GitHub login, such as `octocat`. Replace all of `your-github-login`: only this account can set up, sign in and connect. |
   | `AGENT_LABEL`            | Leave it as `claude.ai`. It is the name Claude's edits carry in History.                                                     |
   | `ALLOWED_REDIRECT_HOSTS` | Leave it as `claude.ai,claude.com`: the only sites a sign-in may return to.                                                  |

4. Choose **Deploy**. When it finishes, Cloudflare shows the relay's address, ending in `workers.dev`.

The Worker's name becomes part of your GitHub App's name. To use your own domain, add it now, before the next step: see [Use your own domain](/docs/relay/manage/#use-your-own-domain).

## 2. Give it a GitHub App

The relay reaches your repositories through a GitHub App of its own, made on your account.

1. Open the relay's address and choose **Set Up This Relay**.
2. Choose **Create GitHub App…**. GitHub opens with the App filled in. It asks to read and write your repositories' contents, and to make repositories (for Add Notebook's **Create New Repo**). Choose **Create GitHub App**, and you come back to the relay.
3. Choose **Install on GitHub…** and pick the repositories that hold your notebooks. **Only select repositories** is fine: you can add more later in the App's settings on GitHub.
4. Choose **Sign In with GitHub**, as the owner. The **Notebooks** page opens.

The App is private to your account, so GitHub installs it only on your own repositories. For a notebook in an organisation, use a token ([below](#a-notebook-the-app-cant-reach)).

## 3. Add your notebooks

On the **Notebooks** page, choose **Add Notebook…** for each notebook the relay should serve. It runs the same steps as in the app ([Your first notebook](/docs/first-notebook/#make-the-notebook)), listing the repositories the App is installed on. **Create New Repo** makes a new private repository for a new notebook.

Each notebook's row shows its repository, branch and folder, how it signs in (**GitHub App** or **Token ending …**), and when it last synced or what went wrong.

### A notebook the App can't reach

1. On GitHub, make a [fine-grained personal access token](https://github.com/settings/personal-access-tokens/new) for the repository, with **Contents: Read and write**.
2. In Add Notebook, open the account menu above the repositories, choose **Manage GitHub Accounts…**, then **Use a Token Instead…**, and paste the token.
3. Pick the repository from that account.

## 4. Use it

- [Connect Claude](/docs/agents/claude-ai/): copy the **Connector Address** from the Notebooks page into Claude.
- [Open Penmoss in a browser](/docs/browser/): go to your relay's address with `/app` after it.

## What the relay keeps

Everything stays in your Cloudflare account, in the relay's own storage, encrypted at rest:

- a copy of each notebook you added;
- your GitHub App's key and secret, your GitHub sign-in, and any notebook tokens;
- the usage record of each browser you keep notebooks in ([Usage data](/docs/help/usage-data/)).

It never shows a key or token on a page; a token shows only its last four characters. The relay connects to GitHub and to the sites in `ALLOWED_REDIRECT_HOSTS`. A browser that chose **Share Usage Data** has the relay pass its usage on to Penmoss.
