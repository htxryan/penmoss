---
title: Git sign-in and tokens
description: How Penmoss signs in to your git host on the Mac, Android and the command line, GitHub accounts and tokens, and the name, email and signature on its commits.
---

Penmoss has no account of its own. Each device syncs with its own sign-in to your git host, the way `git` does.

## On the Mac

Penmoss uses git's own sign-in first: if `git push` works in Terminal for your repository (an SSH key, or a credential helper such as the macOS Keychain or GitHub Desktop's), Penmoss can sync it. Any host works, such as GitHub, GitLab, Bitbucket or your own server.

With no git sign-in for GitHub, Penmoss offers its own:

1. Choose **Sign In with GitHub**. Penmoss shows a code and opens github.com.
2. Enter the code there (**Copy Code** copies it) and approve Penmoss.
3. Back in Penmoss, choose **Continue**.

Penmoss keeps the sign-in in the Keychain, and uses it to list your repositories, sync notebooks it added from GitHub over HTTPS, and [send feedback](/docs/help/feedback/). **Settings → GitHub** shows whose it is, with **Sign Out**.

To use git's sign-in instead, install the GitHub CLI, run `gh auth login`, then `gh auth setup-git`, and choose **Try Again**. If git itself is missing, run `xcode-select --install` in Terminal.

## On Android

The phone syncs over HTTPS only (no SSH), with its own GitHub sign-in or a token, in **Settings → GitHub**:

- **Sign In with GitHub** shows a code: **Copy Code and Open GitHub**, paste it at github.com/login/device and approve.
- **Use a Token Instead…** takes a personal access token. **Open GitHub** makes one with the right permissions ticked; paste it and choose **Add Account**.

A notebook on another host signs in with a token of its own, given when you add it.

## Several GitHub accounts

The Mac and the phone can each keep several GitHub accounts, such as a personal one and a work one.

- **Add one:** **Add Account** in **Settings → GitHub**, or **Add Another Account…** in Add Notebook. GitHub signs in the account its page shows at the top right, so switch to the other account there before you enter the code.
- **Pick one when adding a notebook:** the repositories list shows the account in use at the top. Tap or click it to switch accounts, add one, manage them or refresh the list.
- **Each notebook syncs as the account you added it with**, and keeps working if you later sign out of that account.
- **The first account sends feedback.** **Use for Send Feedback** on another makes it the first.

## Tokens

Use a token for a host or repository your sign-in can't reach, or for a notebook in a GitHub organisation that hasn't approved Penmoss.

| Token for                         | GitHub permissions                                               |
| --------------------------------- | ---------------------------------------------------------------- |
| One notebook's repository         | Fine-grained, that repository only: **Contents: Read and write** |
| Listing and adding any repository | Classic, with the **repo** scope                                 |
| Send Feedback only                | Classic, with the **public_repo** scope                          |

Save a notebook's token on the **Git** tab of its page in Settings: **Sign-In** on the Mac, **Personal Access Token** on Android, then **Save Token**. Penmoss keeps it in the Keychain (encrypted on Android), hands it to git only when it syncs, and never shows it again. **Forget Token** removes it.

When a token expires, the notebook says **Sync Stopped**: save a new one the same way.

On the command line, see [Notebooks and credentials](/docs/reference/cli/#notebooks-and-credentials).

## Your name and email on commits

Penmoss commits as git's `user.name` and `user.email` on the Mac, and as the phone's **Commit Identity** (**Settings → All Notebooks**) on Android. Give one notebook its own under **Commit Name and Email** on its **Git** tab.

If GitHub keeps your email private, it refuses pushes that show it, with the error **GH007**. Set the notebook's **Commit Email** to your no-reply address, `…@users.noreply.github.com`, from GitHub's **Settings → Emails**.

## Signed commits

If your branch requires signed commits:

- **On the Mac:** Penmoss signs as git is configured to (`commit.gpgsign` and your key). **Sign Commits** on a notebook's **Git** tab turns signing off for that notebook.
- **On Android:** turn on **Sign Commits** on the notebook's **Git** tab. Copy the phone's **Signing Key** and add it on GitHub as an SSH key of type **Signing Key**. The commit email must be a verified email of that account. **Make a New Key** replaces the key.
