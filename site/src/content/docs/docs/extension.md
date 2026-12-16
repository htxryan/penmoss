---
title: Browser Extension
description: Connect the Penmoss extension in Chrome, Edge, Brave, Arc, Firefox and other browsers to Penmoss on your Mac or your relay.
---

The Penmoss browser extension works in Chrome, Edge, Brave, Arc, Vivaldi, Opera, Chromium, Firefox, Zen and LibreWolf.

## Install

Install the Chrome Web Store package for any Chromium browser, or the Firefox Add-ons package for Firefox, Zen and LibreWolf.

## Connect browsers on your Mac

On your Mac, the extension connects directly to Penmoss for Mac, with no relay needed.

1. Open Penmoss for Mac and go to **Settings → Browser Extension**.
2. Choose **Connect Browsers**.

Penmoss connects every installed Chromium and Firefox browser on your Mac.

## Use your relay away from your Mac

1. Open the extension's **Options** page.
2. Enter your [relay](/docs/relay/) address and choose **Sign In to Your Relay…**.

The extension uses your Mac when it answers and switches to your relay when your Mac is unavailable. To sign out an extension remotely, open `/app` on your relay, go to **Settings → This Browser**, and choose **Sign Out…** beside it.

## Keyboard shortcuts

| Shortcut              | Action              |
| --------------------- | ------------------- |
| `⌥⇧P` (`Alt+Shift+P`) | Open the side panel |
| `⌥⇧N` (`Alt+Shift+N`) | Open Quick Capture  |
| `⌥⇧S` (`Alt+Shift+S`) | Clip this page      |

Change shortcuts in your browser's extension settings (`chrome://extensions/shortcuts` or `about:addons`).

## Open Notes In

Choose where **Open in Penmoss** opens a note from the extension's **Options** page:

| Option                 | Opens in                                                               |
| ---------------------- | ---------------------------------------------------------------------- |
| **Mac App If Running** | Penmoss for Mac when running, otherwise your relay or an extension tab |
| **Browser App**        | Your relay's `/app` in a browser tab                                   |
| **Extension Page**     | A full browser tab inside the extension                                |

## Privacy when clipping

The extension reads a web page only when you clip it from the popup, the side panel, `⌥⇧S` or the right-click menu. In Chrome, **Save Screenshot** asks for the optional debugger permission the first time you tick it and detaches as soon as the screenshot finishes.

## Journal as New Tab

Turn on **Journal as New Tab** in the extension's **Options** page to open Today's Note and Quick Access in every new browser tab. It is off by default, handing new tabs back to your browser.
