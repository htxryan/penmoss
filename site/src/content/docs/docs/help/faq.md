---
title: FAQ
description: Short answers to common questions about Penmoss, git, agents, devices and costs.
---

## Is Penmoss free?

Yes. It is open source under the MIT licence, with no account and no subscription. GitHub's free plan includes private repositories, and a [relay](/docs/relay/) runs on Cloudflare's free plan.

## Do I need GitHub?

No. On the Mac, any host your `git push` reaches works. On Android, the host must accept HTTPS with a personal access token. GitHub adds conveniences: Penmoss lists your repositories, makes one, and signs you in.

## Can I edit the markdown files directly?

No: the next sync puts a hand-edited file back. Edit in Penmoss, with the [CLI](/docs/reference/cli/), or through an agent. You can read them anywhere ([Notebooks on disk](/docs/reference/notebook-format/)).

## Is there an iPhone app, or Windows or Linux?

Not yet. Use [Penmoss in a browser](/docs/browser/), served by your [relay](/docs/relay/).

## Are my notes encrypted?

Not end to end: your git host can read the files in your repository. Keep it private. See [Privacy and security](/docs/help/privacy/).

## How do I report a bug or ask for a feature?

**Send Feedback** in the app ([Send feedback](/docs/help/feedback/)), or an issue on [GitHub](https://github.com/htxryan/penmoss/issues).
