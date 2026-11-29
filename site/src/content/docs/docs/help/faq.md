---
title: FAQ
description: Short answers to common questions about Penmoss, git, agents, devices and costs.
---

## Is Penmoss free?

Yes. It is open source under the MIT licence, with no account and no subscription. Your git host may charge for its own plans; GitHub's free plan includes private repositories. A [relay](/docs/relay/) runs on Cloudflare's free plan. The open source software Penmoss includes is listed under **Open Source Notices** in **Settings → Updates**.

## Do I need GitHub?

No. On the Mac, any host that `git push` on your Mac can reach works: GitLab, Bitbucket, your own server. GitHub adds a few conveniences: Penmoss can list your repositories, make a private one, and sign you in. On Android, the host must accept HTTPS with a personal access token.

## Do I need to know git?

No. Penmoss commits and syncs for you. It needs a [sign-in](/docs/git/) to your host: Sign in with GitHub, git's own, or a token.

## Can I read my notes without Penmoss?

Yes. Each note is a markdown file in your repository, readable on your host's website, in any editor, or in another markdown app. See [Notebooks on disk](/docs/reference/notebook-format/).

## Can I edit the markdown files directly?

Not usefully: Penmoss writes the files from its own history, and the next sync puts a hand-edited file back. Edit in Penmoss, with the [CLI](/docs/reference/cli/), or through an agent.

## Can I keep notes in a code repository?

Yes. Give the notebook a **Directory**, such as `docs/notes`, and Penmoss writes only there. Its commits say `[skip ci]`.

## What happens if I edit the same note on two devices?

Both edits are kept, with no conflict copies. See [Merging](/docs/help/sync/#merging).

## Is there an iPhone app, or Windows or Linux?

Not as an app yet. On an iPhone, iPad, Windows or Linux, use [Penmoss in a browser](/docs/browser/), served by your [relay](/docs/relay/); it can be added to the home screen. The `penmoss` CLI can be built from source for other systems.

## Which agents work with Penmoss?

On your Mac, any agent that runs a local MCP server or shell commands: Claude Code, Codex, OpenCode, Cursor and others ([Connect an agent](/docs/agents/connect/)). Anywhere else, Claude on the web and on your phone, through your [relay](/docs/agents/claude-ai/).

## Can an agent delete my notes?

An agent can move a note to Trash, which you can undo. Only you can delete a note for good, in the app. Every agent edit is in History, where you can revert it.

## Are my notes encrypted?

They are not end-to-end encrypted: your git host can read the files in your repository, as it can any file there. Keep the repository private. See [Privacy and security](/docs/help/privacy/).

## Why does semantic search download a model?

The model runs on your Mac so that your notes never leave it. It is downloaded once, about 219 MB. You can turn it off in **Settings → Semantic Search**, and **Delete Model…** there deletes it to free the space.

## My daily note has the wrong date

Set the notebook's time zone in **Settings → Daily Notes**. A new notebook starts on America/Chicago.

## How do I report a bug or ask for a feature?

**Send Feedback** in the app ([Send feedback](/docs/help/feedback/)), or an issue on [GitHub](https://github.com/htxryan/penmoss/issues).
