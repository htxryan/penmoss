# Penmoss Browser Extension — Store Listings

Store submission copy, permission justifications, and release metadata for the **Chrome Web Store** (Chrome, Edge, Brave, Arc, Vivaldi, Opera, Chromium) and **Firefox Add-ons (AMO)** (Firefox, Zen, LibreWolf).

## Listing Copy

- **Name:** Penmoss
- **Short description (≤132 chars):** Clip web pages, edit Today's Note, This Week's Note, or a chosen Penmoss note from your browser side panel.
- **Category:** Productivity
- **Homepage:** `https://penmoss.app`
- **Privacy policy:** `https://penmoss.app/privacy`
- **Support / Documentation:** `https://penmoss.app/docs/extension/`
- **Source code:** `https://github.com/htxryan/penmoss`

### Full Description

Penmoss is a local-first, git-backed notes app with no Penmoss account or hosted note server.

The Penmoss browser extension brings your notes directly into Chrome, Edge, Brave, Arc, Vivaldi, Opera, Chromium, Firefox, Zen, and LibreWolf:

- **Side Panel:** Switch between **Today**, **This Week**, or any chosen note (picked from Quick Access or filtered by title or note key) using the full Penmoss editor.
- **Quick Capture (`⌥⇧N`, or `Alt+Shift+Q`):** Capture a thought to Inbox or Today's Note from any tab.
- **Web Clipping (`⌥⇧S` & right-click menu):** Clip the rendered page you are reading—including logged-in and script-drawn pages—with text, pictures, full-page screenshots, or **Selection Only** quotes.
- **Optional Journal as New Tab:** Off by default. Turn it on in **Options** to show Today's Note and Quick Access in every new browser tab; when off, new tabs hand directly over to your browser's own new tab page.
- **Mac-first sync with automatic Relay failover:** Connects directly to Penmoss for Mac over native messaging using your Mac's git credentials, and switches automatically to your self-hosted Penmoss relay when your Mac is unavailable.

## Permission Justifications

| Permission                    | Scope                                                 | Justification                                                                                                                                                                                                                                                                                                                     |
| ----------------------------- | ----------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `storage`                     | Required (Chrome & Firefox)                           | Persists extension preferences (`Open Notes In`, side-panel chosen note, `Journal as New Tab`) and relay bearer session locally in the browser profile.                                                                                                                                                                           |
| `identity`                    | Required (Chrome & Firefox)                           | Runs `identity.launchWebAuthFlow` when the user signs in to their own self-hosted Penmoss relay (`Options → Your Relay`).                                                                                                                                                                                                         |
| `nativeMessaging`             | Required (Chrome & Firefox)                           | Connects to Penmoss for Mac (`app.penmoss.mac`) so the extension uses the user's local git clones, clip guard, and `penmoss://` deep links with no relay required.                                                                                                                                                                |
| `sidePanel`                   | Required (Chrome only; Firefox uses `sidebar_action`) | Displays Today's Note, This Week's Note, or a chosen note in the browser's native side panel (`⌥⇧P`).                                                                                                                                                                                                                             |
| `activeTab`                   | Required (Chrome & Firefox)                           | Grants temporary access to the active tab **only** when the user explicitly triggers Clip This Page, `⌥⇧S`, or a right-click menu item. Penmoss requests no `<all_urls>` host permissions and never reads pages in the background.                                                                                                |
| `scripting`                   | Required (Chrome & Firefox)                           | Injects a single read-only DOM snapshot function into the active tab upon explicit clip action so logged-in and JavaScript-rendered pages clip accurately.                                                                                                                                                                        |
| `contextMenus`                | Required (Chrome & Firefox)                           | Adds right-click actions: Save Selection to Penmoss, Add Selection to Today's Note, Save Link to Penmoss, Clip Linked Page, Save Picture to Penmoss, and Clip This Page.                                                                                                                                                          |
| `debugger`                    | **Optional** (Chrome only)                            | Requested only the first time the user ticks **Save Screenshot** in Chrome. Runs a single `Page.captureScreenshot` beyond the viewport (≤1280 px wide JPEG, capped at 16,384 px) and detaches immediately in `finally`. Never requested on install.                                                                               |
| `chrome_url_overrides.newtab` | Manifest override (feature **off by default**)        | Powers the optional **Journal as New Tab** mode. Off by default: `newtab-boot.js` checks synchronously before first paint and immediately hands over to the browser's own new tab page (`chrome://new-tab-page` in Chromium; `about:blank` in Firefox) with no visible flash. Users opt in explicitly from **Options → New Tab**. |

## Store IDs (Wired in Code)

- **Chrome Web Store Extension ID:** `nlambbpobghbnplpogbgcijdjpjdiieb` (derived from `CHROME_EXTENSION_PUBLIC_KEY` in `apps/extension/src/extension-id.ts`)
- **Firefox Add-ons (AMO) Gecko ID:** `extension@penmoss.app` (`FIREFOX_EXTENSION_ID` in `apps/extension/src/extension-id.ts`)
- Both IDs are pinned in:
  - Mac native host manifests (`apps/desktop/src/native-host-install.ts`)
  - Relay `ALLOWED_EXTENSION_IDS` default (`packages/core/src/extension/index.ts`)

## CI Release Secrets (Never Committed)

Configure these GitHub Actions secrets in the `extension-release` environment before enabling automated store publishing in `.github/workflows/release-extension.yml`:

- **Chrome Web Store:** `CWS_CLIENT_ID`, `CWS_CLIENT_SECRET`, `CWS_REFRESH_TOKEN`, `CWS_EXTENSION_ID`
- **Firefox Add-ons (AMO):** `AMO_JWT_ISSUER`, `AMO_JWT_SECRET`
