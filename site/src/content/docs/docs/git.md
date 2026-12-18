---
title: Git Sign-In and Tokens
description: How Penmoss signs in to your git host on the Mac, Android and the command line, GitHub accounts and tokens, and the name, email and signature on its commits.
---

Each device signs in to your git host itself.

## On the Mac

If `git push` works in Terminal for your repository (an SSH key, or a credential helper), Penmoss syncs it, on any host. With no git sign-in for GitHub, choose **Sign In with GitHub** and approve Penmoss with the code it shows.

If git itself is missing, run `xcode-select --install` in Terminal.

## On Android

The phone syncs over HTTPS only. In **Settings → GitHub**, choose **Sign In with GitHub**, or **Use a Token Instead…**. A notebook on another host takes a token of its own when you add it.

## Several GitHub accounts

GitHub signs in the account its page shows at the top right: switch to the other account there before you enter the code. Each notebook syncs as the account you added it with.

## Tokens

Use a token for a host or repository your sign-in can't reach, or for a GitHub organisation that hasn't approved Penmoss. Save it on the **Git** tab of the notebook's page in Settings.

| Token for                         | GitHub permissions                                               |
| --------------------------------- | ---------------------------------------------------------------- |
| One notebook's repository         | Fine-grained, that repository only: **Contents: Read and write** |
| Listing and adding any repository | Classic, with the **repo** scope                                 |
| Send Feedback only                | Classic, with the **public_repo** scope                          |

For the command line, see [Notebooks and credentials](/docs/reference/cli/#notebooks-and-credentials).

## Your name and email on commits

A notebook on GitHub commits as your GitHub account's no-reply address (`…@users.noreply.github.com`), so your email stays private. Other notebooks commit as git's `user.name` and `user.email` on the Mac, and as **Commit Identity** (**Settings → All Notebooks**) on Android.

To commit as someone else, set **Commit Name** and **Commit Email** on the notebook's **Git** tab. If GitHub refuses the push with **GH007**, set **Commit Email** to the no-reply address in GitHub's **Settings → Emails**.

## Signed commits

- **On the Mac,** Penmoss signs as git is configured to (`commit.gpgsign` and your key).
- **On Android,** turn on **Sign Commits** on the notebook's **Git** tab, and add the phone's **Signing Key** on GitHub as an SSH key of type **Signing Key**. The commit email must be a verified email of that account.
