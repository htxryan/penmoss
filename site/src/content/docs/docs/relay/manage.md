---
title: Manage Your Relay
description: Update your relay, change its settings or domain, control who reaches your notebooks, delete it and fix problems.
---

## Update your relay

Your relay doesn't update itself. Its version is at the foot of every page, and the [htxryan/penmoss-relay](https://github.com/htxryan/penmoss-relay) README shows the newest. To update:

1. Download [`index.js`](https://github.com/htxryan/penmoss-relay/raw/main/index.js) from htxryan/penmoss-relay.
2. In your copy on GitHub, choose **Add file → Upload files**, drop `index.js` in, and choose **Commit changes**.

Cloudflare deploys it in a minute or two, with the matching Penmoss app for `/app`.

## Change its settings

| Setting                  | What it does                                                                                    | Where to change it                                                         |
| ------------------------ | ----------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------- |
| `OWNER_GITHUB_LOGIN`     | The one GitHub account that can set up, sign in and connect                                     | The Worker in Cloudflare's dashboard: **Settings → Variables and Secrets** |
| `AGENT_LABEL`            | The name Claude's edits carry in History; `claude.ai`                                           | `vars` in `wrangler.jsonc`, in your copy on GitHub                         |
| `ALLOWED_REDIRECT_HOSTS` | The sites a sign-in may return to; `claude.ai,claude.com`                                       | `vars` in `wrangler.jsonc`, in your copy on GitHub                         |
| `ALLOWED_EXTENSION_IDS`  | Browser extensions allowed to sign in; defaults to the Chrome and Firefox Penmoss extension IDs | `vars` in `wrangler.jsonc`, in your copy on GitHub                         |
| `RELAY_ORIGIN`           | Optional: the address the relay calls itself, if not the one used                               | `vars` in `wrangler.jsonc`, in your copy on GitHub                         |
| `APPLE_TEAM_ID`          | Optional: Apple Team ID to open relay links in the Mac app                                      | `vars` in `wrangler.jsonc`, in your copy on GitHub                         |
| `ANDROID_CERT_SHA256`    | Optional: signing SHA-256 fingerprint(s) for Android App Links                                  | `vars` in `wrangler.jsonc`, in your copy on GitHub                         |

- A change to `wrangler.jsonc` deploys itself. A variable changed only in the dashboard is replaced at the next deploy.
- **Fix the owner before setup.** The GitHub App is made on the owner's account, so after setup a different owner needs a new relay.
- **Leave `AGENT_LABEL` alone once Claude has edited:** changing it can lose Claude's last few seconds of edits.

## Use your own domain

1. In Cloudflare's dashboard, open the Worker, then **Settings → Domains & Routes → Add → Custom domain**, and enter the domain.
2. If you set the relay up already, open your App's settings on GitHub. Add `https://your.domain/callback` as another **Callback URL**, and save.
3. In Claude, remove the connector and add it again with the new **Connector Address** from the Notebooks page.

## Screenshots of clipped pages

Quick Capture's **Save Screenshot** shows in the browser app only when the relay has Cloudflare's Browser Rendering. To add it, put this line in `wrangler.jsonc` in your relay's repository, and commit:

```jsonc
"browser": { "binding": "BROWSER" },
```

Cloudflare charges for Browser Rendering beyond its free allowance.

## Plugins

A notebook's own [plugins](/docs/plugins/) are off for Claude until you turn them on: on the **Notebooks** page, choose the notebook's **Plugins…**, then **Turn On Its Plugins**.

A drawing Claude makes or changes shows a placeholder picture until an app redraws it, unless the relay has Browser Rendering ([above](#screenshots-of-clipped-pages)), which draws it at once.

## Who can reach your notebooks

- **Only the owner** signs in, with GitHub.
- **Claude** reaches every notebook on the Notebooks page. To stop it, remove the connector in Claude (**Settings → Connectors**). To cut off every connection at once, delete the relay.
- **Browser extensions** listed in `ALLOWED_EXTENSION_IDS` can sign in as the owner with a token that lasts 30 days from last use. To revoke one, open `/app`, go to **Settings → This Browser**, and choose **Sign Out…** beside it.

## Delete your relay

1. In each browser that shared usage data, choose **Delete My Shared Data** in **Settings → Privacy**.
2. In Claude, remove the connector.
3. In Cloudflare's dashboard, delete the Worker, and the KV namespace made with it.
4. On GitHub, delete the App (**Settings → Developer settings → GitHub Apps**, the App, **Advanced**), and the relay's repository if you like.

## Limits

- **One owner.** A relay serves one GitHub account.
- **Connectors over the web.** A client whose sign-in returns to a `https` address in `ALLOWED_REDIRECT_HOSTS` can connect. Clients that sign in through `localhost`, such as Claude Code or Cursor, can't: [connect them on your Mac](/docs/agents/connect/).
- **100 MB per sync** from a browser.
- **About 20,000 notes** in a notebook Claude uses through the relay. A bigger one still opens in a browser.
- **60 web pages an hour** clipped from a browser.
- **GitHub's hourly limit** on each App's requests. Adding many notebooks at once can use it up for a while.

## If something goes wrong

| You see                                                  | What to do                                                                                                                                 |
| -------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| **This Relay Isn't Set Up**                              | Open the relay's address and finish **Set Up This Relay**. If the page says `OWNER_GITHUB_LOGIN` is wrong, [fix it](#change-its-settings). |
| **This App Isn't the Owner's**                           | The App was made by another GitHub account, or `OWNER_GITHUB_LOGIN` is still `your-github-login`. Fix the owner and try again.             |
| **This Setup Expired**                                   | Setup must finish within an hour, in one browser. Start again from **Create GitHub App…**.                                                 |
| **This Relay Is Set Up**                                 | It has an App already. Delete the extra App you just made on GitHub.                                                                       |
| **This Relay Isn't Yours**                               | You're signed in to GitHub as another account. Sign out of GitHub, then sign in as the owner.                                              |
| **This App Can't Connect**                               | The client's sign-in returns to a site not in `ALLOWED_REDIRECT_HOSTS`.                                                                    |
| **This Extension Can't Connect**                         | The extension's ID is not in `ALLOWED_EXTENSION_IDS`. Add it in `wrangler.jsonc` if you built your own extension.                          |
| **This Sign-In Expired**                                 | Sign in again.                                                                                                                             |
| A notebook can't reach its repository                    | Install the App on that repository, or give the notebook a token with **Replace Token…**.                                                  |
| **GitHub's limit on this relay's requests is used up**   | Wait the minutes it names, then try again (**Retry** in Add Notebook).                                                                     |
| **The App Isn't in This Relay** (at `/app`)              | [Update the relay](#update-your-relay).                                                                                                    |
| **That change is too big**                               | An edit from a browser was over 100 MB. Add large files from the Mac or phone.                                                             |
| **The repository has too many files for GitHub to list** | Claude can't use a notebook this big through a relay. [Connect Claude on your Mac](/docs/agents/connect/) instead.                         |
| Claude says the connector failed                         | Remove the connector in Claude, and add it again with the address from the Notebooks page.                                                 |
