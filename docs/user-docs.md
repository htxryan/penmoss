# Writing the user docs

The user docs are `site/src/content/docs/docs/`, served at penmoss.app/docs: one page per topic (A1722), saying only what a person can't find out any other way (A1724, A1726, A1728). This page is the rule (A1725). The `penmoss-docs-review` skill checks a change against it, and `scripts/docs-style.mjs` (in `task lint`) catches what a script can.

## The test for every sentence

**Would someone be stuck without this sentence, with no other way to find it out?** Other ways count: the screen, trying it, the app's own message when something goes wrong, the release notes. If they have one, cut the sentence. When in doubt, cut. A three-line page is fine; a section with one sentence usually goes (A1728).

Write the docs for what the app can't say for itself: how to set something up, the syntax people type, and what Penmoss does with their data. Never describe the app.

## Cut

| Kind                        | Looks like                                                                                                                                                                                 |
| --------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Anything found by trying it | "Choose **Done** to put the drawing in the note; on Android, the back gesture does the same", "Point at a block and drag its handle (⠿) to move it", "Long-press a note for its actions"   |
| A tour of the screen        | "A note's ⋮ menu has **View Metadata**, **Comments** …", "Select text to show the formatting toolbar …", "**Settings → Storage** shows the space …", every choice of a setting or filter   |
| Situations few people meet  | "A note saved by a newer version of Penmoss opens read-only until you update", "If ⌃ and a digit switch Spaces on your Mac, rebind them", "If the hotkey does nothing, another app has it" |
| Layout and window trivia    | "In a window 700 points wide or narrower, the strip becomes a **Tabs** button", "Note windows don't reopen after you quit"                                                                 |
| Power-user extras           | `penmoss://` links, checking a download's SHA-256, `adb install`, streaming logs                                                                                                           |
| History and migration       | "Commands copied before November 2026 …", "older copies", "predates", "no longer", "used to"                                                                                               |
| Internals                   | How sync, the `.penmoss` folder or attachments work inside; retry intervals, timeouts, caches (Notebooks on Disk and Usage Data are the exceptions)                                        |
| Reassurance and filler      | "nothing is lost", "is fine", "you can always", "This page shows …", "simply", "Note that", example prompts                                                                                |
| Repeats and pointers        | A shortcut, a sync time or a rule written out where another page owns it; "The keys are on Keyboard shortcuts", "Each item is also an **Insert: …** command"                               |

## Keep

- **Setting up:** installing, making and adding notebooks, signing in to git, connecting agents, the relay. Steps, in order.
- **What people type:** markdown, links, search operators, template placeholders, the CLI and the MCP tools.
- **Hidden keys and gestures** that the screen never shows, in [Keyboard shortcuts](/docs/shortcuts/) where they can be.
- **Errors people meet, with the fix**, in a table on the page that owns them: GH007, Sync Stopped, the relay's setup errors.
- **Privacy and security:** what leaves the device, where tokens are kept, what is never recorded, who can delete for good. Usage Data keeps its full detail.

## Who owns what

A fact lives on one page; the others link to it.

| Fact                                          | Owner                                                 |
| --------------------------------------------- | ----------------------------------------------------- |
| When each device, agent and the relay syncs   | `help/sync.md` (When each device syncs)               |
| The owner check                               | `history.md` (The owner check)                        |
| Git sign-in, accounts, tokens, commit names   | `git.md`                                              |
| Where each setting is kept                    | `reference/settings.md` (Where settings are kept)     |
| What is recorded, and how to see or stop it   | `help/usage-data.md`; `help/privacy.md` summarises it |
| Updating the relay                            | `relay/manage.md` (Update your relay)                 |
| The CLI for agents, and allowing its commands | `reference/cli.md` (Agents and the CLI)               |
| Features, and where each works                | `index.mdx` (Features)                                |
| Every shortcut                                | `shortcuts.md`                                        |

## Shape

- **Steps are a numbered list**, one action each. Choices, settings and comparisons are a table. Parallel facts are bullets, with a bold lead-in when people scan them.
- **Short paragraphs:** three sentences is plenty. The lint stops a paragraph or bullet at more than four sentences or 80 words.
- **Lead with the action**, in the imperative: "Choose **Copy**", not "You can choose **Copy**".
- **Names as on screen:** bold, Title Case, with their path (**Settings → Sync**). The Mac's keys first, then Android's, Windows' and Linux's.
- **Platforms on one page:** a short difference goes in brackets, "(⋮ on Android)"; a longer one gets its own section, such as On Android.
- **Headings are anchors** the apps, the site and other pages link to. Before renaming or removing one, `git grep '#the-anchor'`. A page that moves gets a redirect in `site/astro.config.mjs`.
- **A new page** gets its sidebar entry, and the site test that counts the sidebar changes with it.

## Before you push

1. `task lint`, which runs `scripts/docs-style.mjs`.
2. `task site:build`: it fails on a broken internal link.
3. `task site:test`: some tests pin phrases. Change a test only to follow the docs, never to drop a privacy check.
4. Review the change with the `penmoss-docs-review` skill.
