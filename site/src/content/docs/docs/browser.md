---
title: Penmoss in a browser
description: Use the whole Penmoss app in any browser, on any computer or phone, from your own relay.
---

Your [relay](/docs/relay/) serves the whole Penmoss app to any browser: on Windows or Linux, an iPhone or iPad, or a computer that isn't yours. Nothing is installed, and your notes go only between the browser, your relay and GitHub.

## Open it

1. Go to your relay's address with `/app` after it, such as `https://penmoss-relay.you.workers.dev/app`.
2. Sign in with GitHub, as the relay's owner.
3. Answer **Is This Your Computer?** (below).

The sidebar lists the notebooks your relay serves. If there are none yet, choose **Add Notebook…**.

## Is this your computer?

|                    | **My Computer**                                                   | **Shared Computer**                                              |
| ------------------ | ----------------------------------------------------------------- | ---------------------------------------------------------------- |
| Your notebooks     | Kept in this browser, so they open at once                        | Read again each time; nothing outlives the tab                   |
| Your edits         | Pushed as on the Mac                                              | Pushed at once; the browser asks before you close a tab mid-push |
| You stay signed in | 30 days from your last visit                                      | Until you close the tab, or 5 minutes away from it               |
| Usage data         | Asks once, as the Mac does ([Usage data](/docs/help/usage-data/)) | Never recorded                                                   |

Change it later with **Keep Notebooks Here** in **Settings → This Browser**.

## Add it to your home screen

It then opens like an app, in its own window, with the phone layout on a phone.

- **iPhone and iPad:** in Safari, tap **Share**, then **Add to Home Screen**.
- **Android:** in Chrome, tap **⋮**, then **Add to Home Screen** (or **Install App**).
- **A computer:** in Chrome or Edge, click the install button at the end of the address bar.

## How it differs from the Mac app

It works like the Mac app, with the same editor, sidebar and Settings. [What works where](/docs/#what-works-where) lists what it leaves out.

- **Notebooks are your relay's.** **Add Notebook…**, **Remove from This Relay…** and **Replace Token…** change the relay's list, the one Claude uses too.
- **Edits sync through GitHub.** Your Mac gets them at its next sync. History names the browser, such as "Chrome on Windows".
- **Updates come with the relay.** [Update your relay](/docs/relay/manage/#update-your-relay), and the browser gets the new app next time it opens.

## Sign out

**Settings → This Browser → Sign Out…** pushes anything not yet on GitHub, then forgets your notebooks in this browser and signs you out. Your notebooks stay in their repositories and on your other devices.
