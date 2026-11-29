---
title: Your first notebook
description: Make a notebook in a private git repository, on the Mac or your phone.
---

A **notebook** is a git repository, or a folder in one, that Penmoss keeps your notes in, as markdown files you can read without Penmoss.

## Before you start

- **A git host.** GitHub works best: Penmoss lists your repositories and can make one for you. Any host your Mac's `git push` reaches works too.
- **A sign-in to it.** See [Git sign-in](/docs/git/).

:::caution[Keep it private]
Penmoss doesn't check who can read your repository. Make it **private**.
:::

## Make the notebook

1. Open Penmoss and choose **Get Started**.
2. Choose **Start a New Notebook**, then **Continue**.
3. Choose where it goes:
   - **Create New Repo** (recommended): Penmoss makes a private, empty repository on GitHub. Give the notebook a name, and choose **Change** to put it under an organisation instead of your account.
   - **Use Existing Repo:** pick one of your GitHub repositories. If it has several branches, pick one; if it holds other files, such as code, pick the folder the notebook goes in, or make one.
   - **Paste a URL:** for another host. Make an empty private repository there, and paste its SSH or HTTPS address.
4. Name the notebook and choose **Make Notebook**.

Penmoss runs the first sync and opens a **Welcome to Penmoss** note. On the Mac it also offers [AI Descriptions](/docs/ai-descriptions/).

- **The first sync fails:** **Retry**, or **Open Anyway** and let it sync later.
- **The repository already holds a notebook:** Penmoss offers to open it instead.

### More options

With an empty repository or a pasted URL, **More Options** sets:

- **Branch:** `main` unless you say otherwise.
- **Folder:** a folder in the repository to keep the notebook in, such as `docs/notes`. Penmoss writes only inside it.

## More notebooks

**Settings → All Notebooks → Add Notebook…** (**+ Add Notebook** on Android) runs the same steps.

## Next

- [The editor](/docs/editor/): write your first notes.
- [More devices](/docs/more-devices/): open the notebook on your phone or another Mac.
- [How agents work](/docs/agents/): let an agent work with it.
