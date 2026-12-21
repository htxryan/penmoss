# Usage analytics and local logs

How Penmoss records usage, sends it with consent, and keeps scrubbed logs (PEN-137; decisions A1635 to A1646 in [`decisions.md`](decisions.md)). What a person sees is in the user docs: [Usage data](../site/src/content/docs/docs/help/usage-data.md) and [Send feedback](../site/src/content/docs/docs/help/feedback.md).

## The model

- Every client (the Mac app's page and main process, Android, the CLI, the local MCP server) records each interaction **by name** into a store on its device, from the first launch, whatever the person answered.
- The answer only decides whether events leave the device. An event's state is set when it is recorded: `pending` (no answer yet: sent only if the first answer is Yes), `local` (No, or `DO_NOT_TRACK`: never sent), `waiting` (Yes), then `sent` or `refused`.
- Only the Mac app's main process and Android's WorkManager send, to `apps/telemetry` on t.penmoss.app, which writes D1. The CLI and MCP server write the Mac's shared store and the app sends their events.

## Shared code

`packages/core/src/analytics/` (`@penmoss/core/analytics`, runs anywhere):

| File           | Holds                                                                                                                                       |
| -------------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| `events.ts`    | The event and batch format, kinds, buckets, states and their labels                                                                         |
| `catalogue.ts` | Every name an event may carry, by kind                                                                                                      |
| `validate.ts`  | `eventProblem` and `validateBatch`: each prop typed for its kind, or for its name where `NAME_PROP_SPECS` lists one, so no free text passes |
| `limits.ts`    | The adjustable limits, their ranges and `readLimits()`                                                                                      |
| `consent.ts`   | The consent file's shape, `stateFor`, `envOptsOut`                                                                                          |
| `actors.ts`    | `agentClientOf` (an MCP client's name to a fixed list) and `cliActor`                                                                       |
| `scrub.ts`     | The log scrubber (`createScrubber`, `scrubLogLine`)                                                                                         |
| `log-block.ts` | What a bug report attaches and its collapsed block in the issue                                                                             |
| `recorder.ts`  | `Recorder`: stamps session, `seq` and time, checks, hands to a sink                                                                         |
| `copy.ts`      | Every string the analytics screens show, with `{device}`; exported to Android                                                               |
| `scroll.ts`    | `fractionOf` and `ScrollGate`: a scroll event's position and its settle, gap, repeat and reset rules (PEN-175)                              |
| `detail.ts`    | Session detail (PEN-177): block tokens, the shape's caps, `clampUsage`, `TypingGate`, `replayShape`                                         |
| `viewer.ts`    | The viewers' types, and `propsLine`: props as `key: value`, a list cut after 12 items with `… +N`                                           |

`packages/core/src/analytics/host.ts` (`@penmoss/core/analytics/host`): the host, `Analytics`, the answer, the stamper and the sender, which the Mac's main process and a kept browser's record on its relay share (A1713). Where the answer and the ref key are kept is the host's (`AnalyticsKeeping`), and so is its store (`StoreApi`).

`packages/core/src/analytics/node/` (Node, and the relay's Worker under `nodejs_compat`): the SQLite store (`store.ts`, through `node:sqlite`, or over another SQLite with `AnalyticsStore.over`), the consent file in `~/.penmoss/analytics.json` (`consent-file.ts`), the sender (`sender.ts`) and the ref key in `~/.penmoss/analytics-key` (`ref-key.ts`, PEN-177). `PENMOSS_HOME` moves `~/.penmoss` and `PENMOSS_ANALYTICS_URL` the endpoint, for tests.

Android follows the same contracts in `apps/android/contract/`: `analytics-catalogue-v1.json` (the slim shipped runtime catalogue — names, setting words, CLI flags and kind clients, A1989), `analytics-v1.json` (test-only prop specs, retired click ids and replay cases, never packaged into the APK), the format, limits and patterns as generated Kotlin (`AnalyticsCore.kt`), the strings too (`AnalyticsCopyText.kt`, PEN-222), `scrub-v1.json` (scrubber cases) and `scroll-v1.json` (the scroll gate's cases). `@penmoss/analytics`'s tests write them with `PENMOSS_WRITE_CONTRACTS=1` and check them otherwise.

## Prop types

A prop is one of: an enum, a boolean, a count bucket, a duration bucket, a normalised key combination, the CLI's flag names, a setting's value, a catalogued screen, a length (a whole number of CSS px or dp, a multiple of 10, 0 to `MAX_LENGTH`; `lengthOf` rounds one), a fraction (0 to 1 in whole hundredths; `fractionOf` makes one, PEN-175), or one of session detail's (PEN-177): a `ref` (16 lower-case hex characters), an `index` (a whole number 0 to 5,000), `chars` (a whole number 0 to 1,000,000, exact) or a `shape` (block tokens, below). Props are typed per kind in `PROP_SPECS`, except for the names `NAME_PROP_SPECS` lists, which take only their own: `app window` (window, width, height, fullScreen, maximised) and `app layout` (window, sidebar, sidebarWidth, panel, fullWidth, themeMode, tabs). No other `app` name takes those, so `app launch` with a width is refused (PEN-174). Every `note` and `tree` name has its own entry there too (PEN-177).

## Window and layout events

- `app window`: the Mac's main process records it (`apps/desktop/src/window-events.ts`, through `track()` and the capture window) as a window shows, 500 ms after a resize, maximise or zoom settles, and at once on full screen; never on a move. Android records it from each Activity (`WindowEvents.kt`). A record that matches the window's last one is dropped.
- `app layout`: the page records it (`apps/web/src/analytics/layout.ts`): each part comes from the component that owns it through `useLayoutPart`, and one event follows 500 ms after the last change, if the layout differs from the last one recorded. Android's notebook screen does the same (`LayoutEvents.kt`), without tabs or a sidebar width.
- The CLI and MCP server never record either.

## Scroll events

`scroll <area>` with one prop, `position`: how far down the area is, 0 at the top to 1 at the bottom, in hundredths (PEN-175). The areas are `SCROLL_NAMES`: `note`, `sidebar`, `sidebar.folders`, `sidebar.recent`, `sidebar.tags`, `settings` and `settings.nav` (Android's drawer has no inner scrollers, so it records only `sidebar`). `sidebar.folders` is the notebooks' trees (`.sb-notebooks-body`), which scroll on their own in a window taller than 54rem; in a shorter one the sidebar scrolls as one (A521) and records `sidebar`. Only the apps send them (`KIND_CLIENTS`).

- One copy of the rules, core's `ScrollGate`: recorded 300 ms after the area stops moving; at most one per area a second, a position that settles sooner held and the latest recorded when the second is up; a position equal to the area's last dropped; that memory goes back to the top when the area's content changes (another note, another Settings page), so a screen that opens at the top records nothing. Scrolls the app makes (restoring a tab's place, a jump to a heading) count too.
- The page: `useScrollArea(area, ref, contentKey)` in `apps/web/src/analytics/scroll.ts` on each scroller. A preview passes no ref and records nothing.
- Android: `TrackScroll(area, state, contentKey)` in `ScrollEvents.kt`, Kotlin's twin of the gate, checked against `scroll-v1.json`. The note is the editor page's: it runs core's gate and posts a `scroll` message, which `EditorWebView` checks and records.
- The dashboard's Paths and Never Used leave scroll events out.

## Session detail

What a replay of a note needs, in the standard Share Usage Data set (PEN-177; one opt-in, no second switch). Three kinds, from the apps only (`KIND_CLIENTS`):

| Event                                       | Props                                                                                                         | When                                                                                     |
| ------------------------------------------- | ------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------- |
| `note open`                                 | `note`, `folder` (absent at the top level), `how` (`open`, `switch`, `resync`), `titleChars`, `shape`, `more` | A note shows or its tab is switched to; `resync` after a change too large for one splice |
| `note typing`                               | `note`, `block` or `title`, `typed`, `deleted`, `remote`                                                      | At most once a second per block while its text changes                                   |
| `note blocks`                               | `note`, `block`, `removed`, `inserted`, `remote`                                                              | Blocks added, removed, split, merged, moved or changed in kind: one splice               |
| `note cursor`                               | `note`, `block` or `title`                                                                                    | The cursor settles (300 ms) in another block, at most once a second                      |
| `note select`                               | `note`, `block`, `chars`, `span`                                                                              | A non-empty selection settles, a repeat dropped                                          |
| `input <dialog>`                            | `field` (`query`, `name`, `title`, `body`, `url`, `other`), `chars`                                           | 500 ms after typing stops in a field, or when it closes with a change pending            |
| `tree expand`, `tree collapse`, `tree open` | `folder`, `note` (open), `depth`, `source` (`click`, `key`, `reveal`)                                         | A folder in the sidebar tree opens or closes; a note is opened from it                   |

- **Tokens.** A shape is the note's blocks in reading order (`BLOCK_PATTERN`): `p:182`, `h2:18`, `li.<b|n|t>.<depth>:<len>`, `quote`, `code`, `callout`, `math`, `raw` and `table.<rows>x<cols>`, each `:<length>`; `image`, `embed`, `hr`, `file`, `drawing`, `other` without. A list item is a block; a quote, callout or table is one whatever it holds. No word passes the pattern. A shape stops at 5,000 tokens or 32 KB as JSON and then says `more: true`; `clampUsage` holds every number to its type, and a splice too large is sent as `note open` with `how: resync`. The open is recorded once the note's content has loaded, never from the empty placeholder an editor shows first: a note whose text arrives after the editor mounts (the Mac reads it from disk) sends its open with the first document that isn't the placeholder, in place of a splice; a note that is really empty sends it as the person first edits it, or as it closes.
- **Gates.** `TypingGate` adds up typed and deleted characters per block and emits at most once a second; any splice flushes it first. The cursor, the selection and a field's length use `SettleGate`, the generalised `ScrollGate` (starts with nothing recorded, `flush()`, `mark()`), pinned for Kotlin by `scroll-v1.json`'s `values`. Changes by sync, an agent or another window are recorded with `remote: true`, never as a cursor or selection. `replayShape(open, events)` applies a session's events to its opening shape: the editor tests' oracle.
- **The tree on Android.** Android has no sidebar tree: its tree is the notes list. `tree expand` is a folder's page opened from the list (or from a folder's page, one level deeper), `tree collapse` is that page left however it is left (its top bar's Back is `click`; the system Back, its gesture or a predictive back once it commits is `key`; a page opened over it, or a rotation, is not a collapse), and `tree open` is a note opened from the list. So a replay reads a folder page's open and close as the Mac's sidebar folder opening and closing.
- **Android's timing.** An event naming a note or folder recorded before the consent state is read is buffered and named by its ref when stored, never dropped. What the editor page sends is recorded while the note screen is resumed, and held otherwise: released once it is shown, kept as a shown screen goes (its last bursts), dropped if it never was. A page made again behind Settings records no open (A1670).
- **Refs.** A note or folder is named by `hex(HMAC-SHA256(key, type + ":" + id))[0..16]`. The key is 32 random bytes in `~/.penmoss/analytics-key` (mode 0600, created with an exclusive create so two processes agree), not in `analytics.json`, which a released CLI rewrites with only the fields it knows; on Android it is in `ConsentStore`. Only the Mac's main process and Android's Kotlin hold it: the page sends real ids in a `refs` field beside an event's props, and main swaps them for refs before it checks and stores. Resetting the analytics ID (Reset My Analytics ID, Delete My Shared Data, `penmoss analytics reset` and `forget`) makes a new key. An event recorded before the reset that reaches the key's holder after it (the page's queue, a burst still flushing, usage Android's note screen held while Settings was in front) is named by the key current at its `at` and kept on the device, Not Shared, so nothing links the old ID with the new; the Mac's main keeps the replaced keys in memory for that, and the page flushes its queue before it asks for the reset. `analytics-v1.json`'s `refVectors` pin TypeScript and Kotlin to the same refs. The key is never in a batch, the status, Copy as JSON, a log line or a bug report.
- **Volume.** Writing for two hours a day makes about 15,000–20,000 events a day, so Keep at Most is 200,000 by default (500–2,000,000), `EVENT_BYTES` is 500, and the Worker takes 60 batches a minute per install and 240 per address.
- **Keeping.** The Worker keeps note, input and tree events 90 days (the Sessions tab's raw window, A1661), and prunes them first each night with their own budget of 400 statements of 5,000 rows. When D1's size (`meta.size_after` on the night's first query) passes 8 GB, it deletes as many of the oldest of them as bring the estimate back to 7.5 GB, worked out once from the size and the row count; no other kind is pruned early, and with none left it logs `d1 over 8 GB with no session detail left to prune`. The rollups count them for 25 months.
- The dashboard's Paths and Never Used leave them out, as they do scroll; the Sessions tab lists them, a shape cut after 12 tokens.

## Adding a tracked control

Every control has its own id, or a written reason it isn't a control (PEN-175). A shared fallback that many controls record under says nothing, so the wrappers (`MenuItem`, `Menu`, `Switch`, `SectionHead`, `ActionToast`, `Select`, the first run's `Action`, `LinkButton` and `Option`; Android's `Primary`, `Plain`, `Options` and `Link`) take an id from each caller, and the ids they used to give (`RETIRED_CLICK_NAMES`) fail the catalogue tests.

1. Give it a stable id: a `data-command` (counted by its command's run), or `data-event="<area>.<thing>"` on the web, `Modifier.tracked("<area>.<thing>")` on Android. Ids match `^[a-z][a-z0-9-]*(\.[a-z0-9-]+){1,4}$` and are never built from data. A control the Mac and Android both have takes one id on both. A `<select>` or a range input records `click <id>` once on change (a slider when let go), never its value.
2. Add the id to `CLICK_NAMES` in `catalogue.ts` (a new screen, dialog, setting, CLI command or MCP tool goes in its own list), and write the contract again.
3. The ingest Worker must know the name before an app that sends it is released: it drops names it doesn't know. Merging to main deploys it (`.github/workflows/telemetry.yml`, A1956), minutes before that commit's Alpha builds; `task telemetry:deploy` does it by hand. The catalogue only grows.

`penmoss/tracked-control` (ESLint, over `apps/web/src`, `packages/ui/src` and `packages/editor/src`), `apps/web/test/unit/analytics-catalogue.test.ts` and Android's `TrackedControlsTest` fail on a control without an id, or an id the catalogue lacks. The editor's widgets are built without JSX, so the runtime audit, `apps/web/test/e2e/tracked-controls.spec.ts`, walks a tour of the app (every Settings page, a note holding every widget, its menus, each first-run step) and fails on any visible button, link, select, switch, option, tree item or slider without its own id. On Android, `ControlScan` (behind `TrackedControlsTest`) also asks a Slider or RangeSlider for a tracked `onValueChangeFinished`, an ExposedDropdownMenuBox, a PullToRefreshBox, a `pointerInput` tap gesture and a `LinkAnnotation` for an id, and each call of the first run's Primary, Plain, Options and Link for its `event =`; a marker inside a control's content (`text = { … }`) is not the control's. Its note editor page posts each use of an editor widget's `data-event` as a `click` message, and the app records it under the same id when the catalogue lists it.

### Opting out

A control that isn't one (a drag handle, a preview's shield) says why, in at least three words: `data-untracked="<reason>"` on the element (the lint rule and the runtime audit both read it; an `eslint-disable` of the rule is refused), or `// untracked: <reason>` on Android.

## The Mac app

- `apps/desktop/src/analytics.ts`: core's host over the consent file (watched, so a CLI change shows in Settings) and the ref key's file; the host stamps the page's events and sends (every 60 s, at 25 waiting, and at quit), and `services.ts` puts the IPC behind `window.penmossDesktop.analytics`. A worker thread owns `~/.penmoss/analytics/events.db`, so no SQLite call runs on the main thread.
- `apps/desktop/src/log-file.ts`: `~/Library/Logs/Penmoss/penmoss.log`, scrubbed as written, rotated by size and count, trimmed by age hourly; a backwards tail reader for bug reports. `PENMOSS_LOG_DIR` moves it for tests.
- The page records through `apps/web/src/analytics/record.ts`; outside the Mac app it fills `window.__penmossAnalytics`, which the web suite reads.

## A browser

At a relay's `/app` (A1713), a kept browser's `window.penmossDesktop.analytics` is `apps/web/src/relay/app-bridge.ts`'s, over `POST /app/analytics`. The relay runs core's host and store for each kept browser in a Durable Object of its own (`analytics:<browser id>`, `apps/relay/src/browser-analytics.ts`), over that object's SQLite, with the answer and the ref key in its blobs. Its events carry `client: browser`, and the Mac build's version that goes with the relay (A1715): the newest `build-N` tag at or before the relay's commit, versioned as CI versions that Mac build, with the Mac's channel rule. A shared computer has no record (the route refuses it, and the page has no bridge), Global Privacy Control or Do Not Track keeps the record local, and Sign Out clears it. There is no log file, so Privacy has no Logs row and Advanced only the usage record's limits; the copy says "on your relay" (`copy.ts`, the `browser` platform).

## The Workers

- `apps/telemetry` (t.penmoss.app): `POST /v1/batch`, `POST /v1/forget`. Schema in `migrations/`, named queries in `queries/`, a nightly cron for rollups and pruning: events 13 months, session detail 90 days, rollups 25 months.
- `apps/telemetry-dashboard` (stats.penmoss.app): read-only views over the named queries and rollups, behind Cloudflare Access; it verifies the Access JWT on every request. Its Sessions tab (PEN-173, A1661) lists recent sessions and shows one session's events in order, split by screen, beside its install's other sessions; it reads raw events from the last 90 days and shows an install only by its first 8 hex characters. A session from the Mac or Android also has Playback (PEN-178, A1672): Play draws the session in a frame of the app's own stylesheets and markup at the recorded window's size (its layout, theme, screens, dialogs, scrolling, and notes as lorem ipsum in the recorded shape, typing in and out), with Pause, 1×, 2×, 4×, a scrubber and the timeline marking the event played. The dashboard records no usage of its own.

| Task                               | Does                                                        |
| ---------------------------------- | ----------------------------------------------------------- |
| `task telemetry:query -- <name>`   | Runs a named query against the remote D1 and prints a table |
| `task telemetry:sql -- "<select>"` | Runs any SQL against the remote D1 (from your own terminal) |
| `task telemetry:deploy`            | Applies migrations and deploys the ingest Worker            |
| `task dashboard:deploy`            | Builds and deploys the dashboard                            |

Setting up (Ryan, once): create the D1 database `penmoss-telemetry` and put its id in both `wrangler.jsonc` files; add the custom domains t.penmoss.app and stats.penmoss.app; create a Cloudflare Access application for stats.penmoss.app allowing only your identity, and set its aud tag and team domain as the dashboard's secrets. Deploy the ingest Worker before the first app release that sends.

## Proof and checks

- The canary notebook (`packages/core/test/fixtures/canary-notebook/`) is full of distinctive names; the canary tests search the local store, the requests, D1 rows, dashboard answers and filed issue bodies for every one of them.
- Performance budgets at the largest limits (2,000,000 events with session detail among them, 400 MB of logs) are `*.budget.test.ts` files, run with `PENMOSS_BUDGETS=1`.
