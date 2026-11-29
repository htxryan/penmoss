---
title: Manage your relay
description: Update your relay, change its settings or domain, control who reaches your notebooks, delete it, read its logs and fix problems.
---

## Update your relay

Every relay page ends with its version, such as **Penmoss Relay c8ab2a16 (26 Nov 2026)**. The [htxryan/penmoss-relay](https://github.com/htxryan/penmoss-relay) README shows the newest. Your copy doesn't update itself:

1. Download [`index.js`](https://github.com/htxryan/penmoss-relay/raw/main/index.js) from htxryan/penmoss-relay.
2. In your copy on GitHub, choose **Add file → Upload files**, drop `index.js` in, and choose **Commit changes**.

Cloudflare deploys it in a minute or two, with the matching Penmoss app for `/app`. Your App, notebooks and connector stay as they are.

- **No app at `/app` after updating:** your copy predates the browser app. Upload [`wrangler.jsonc`](https://github.com/htxryan/penmoss-relay/raw/main/wrangler.jsonc) and [`fetch-app.mjs`](https://github.com/htxryan/penmoss-relay/raw/main/fetch-app.mjs) with `index.js`, once.
- **Create New Repo is refused:** your App predates it. On GitHub, open the App's settings, set **Administration** to **Read and write**, save, then accept the new permission where the App is installed.

## Change its settings

| Setting                  | What it does                                                      | Where to change it                                                         |
| ------------------------ | ----------------------------------------------------------------- | -------------------------------------------------------------------------- |
| `OWNER_GITHUB_LOGIN`     | The one GitHub account that can set up, sign in and connect       | The Worker in Cloudflare's dashboard: **Settings → Variables and Secrets** |
| `AGENT_LABEL`            | The name Claude's edits carry in History; `claude.ai`             | `vars` in `wrangler.jsonc`, in your copy on GitHub                         |
| `ALLOWED_REDIRECT_HOSTS` | The sites a sign-in may return to; `claude.ai,claude.com`         | `vars` in `wrangler.jsonc`, in your copy on GitHub                         |
| `RELAY_ORIGIN`           | Optional: the address the relay calls itself, if not the one used | `vars` in `wrangler.jsonc`, in your copy on GitHub                         |

- A change to `wrangler.jsonc` deploys itself. A variable changed only in the dashboard is replaced at the next deploy.
- **Fix the owner before setup.** The GitHub App is made on the owner's account, so after setup a different owner needs a new relay.
- **Leave `AGENT_LABEL` alone once Claude has edited.** Changing it makes the relay read every notebook again from GitHub, losing any edit Claude made in the last few seconds.

## Use your own domain

1. In Cloudflare's dashboard, open the Worker, then **Settings → Domains & Routes → Add → Custom domain**, and enter the domain.
2. If you set the relay up already, open your App's settings on GitHub. Add `https://your.domain/callback` as another **Callback URL**, and save.
3. In Claude, remove the connector and add it again with the new **Connector Address** from the Notebooks page.

The `workers.dev` address keeps working beside it.

## Who can reach your notebooks

- **The owner** signs in with GitHub. A session on the relay's pages lasts 12 hours; **Sign Out** is beside your name on the Notebooks page. Browser sessions are described in [Penmoss in a browser](/docs/browser/#is-this-your-computer).
- **Claude** reaches every notebook on the Notebooks page. To stop it, remove the connector in Claude (**Settings → Connectors**). The relay keeps no list of connections, and revoking it on GitHub doesn't end them: to cut off every connection at once, delete the relay.
- **One notebook:** **Remove…** beside it on the Notebooks page. The relay pushes Claude's last edits first, then forgets its copy. The notes stay in the repository, and the App stays installed on it.

## Delete your relay

1. In each browser that shared usage data, choose **Delete My Shared Data** in **Settings → Privacy**.
2. In Claude, remove the connector.
3. In Cloudflare's dashboard, delete the Worker, and the KV namespace made with it.
4. On GitHub, delete the App (**Settings → Developer settings → GitHub Apps**, the App, **Advanced**), and the relay's repository if you like.

Your notebooks' repositories are not touched.

## Logs

Open the Worker in Cloudflare's dashboard and choose **Observability** for its logs, or stream them in a terminal with `npx wrangler tail` and the Worker's name. They name repositories and the errors GitHub gave.

## Limits

- **One owner.** A relay serves one GitHub account.
- **Search by words.** Semantic Search runs only on a Mac.
- **Connectors over the web.** A client whose sign-in returns to a `https` address in `ALLOWED_REDIRECT_HOSTS` can connect. Clients that sign in through `localhost`, such as Claude Code or Cursor, can't: [connect them on your Mac](/docs/agents/connect/).
- **100 MB per sync** from a browser.
- **GitHub's hourly limit** on each App's requests. Adding many notebooks at once can use it up for a while.

## If something goes wrong

| You see                                                | What to do                                                                                                                                 |
| ------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------ |
| **This Relay Isn't Set Up**                            | Open the relay's address and finish **Set Up This Relay**. If the page says `OWNER_GITHUB_LOGIN` is wrong, [fix it](#change-its-settings). |
| **This App Isn't the Owner's**                         | The App was made by another GitHub account, or `OWNER_GITHUB_LOGIN` is still `your-github-login`. Fix the owner and try again.             |
| **This Setup Expired**                                 | Setup must finish within an hour, in one browser. Start again from **Create GitHub App…**.                                                 |
| **This Relay Is Set Up**                               | It has an App already. Delete the extra App you just made on GitHub.                                                                       |
| **This Relay Isn't Yours**                             | You're signed in to GitHub as another account. Sign out of GitHub, then sign in as the owner.                                              |
| **This App Can't Connect**                             | The client's sign-in returns to a site not in `ALLOWED_REDIRECT_HOSTS`.                                                                    |
| **This Sign-In Expired**                               | Sign in again.                                                                                                                             |
| A notebook can't reach its repository                  | Install the App on that repository, or give the notebook a token with **Replace Token…**.                                                  |
| **GitHub's limit on this relay's requests is used up** | Wait the minutes it names, then try again (**Retry** in Add Notebook).                                                                     |
| **The App Isn't in This Relay** (at `/app`)            | [Update the relay](#update-your-relay), with the one-time files.                                                                           |
| **That change is too big**                             | An edit from a browser was over 100 MB. Add large files from the Mac or phone.                                                             |
| Claude says the connector failed                       | Remove the connector in Claude, and add it again with the address from the Notebooks page.                                                 |
