# Writing the user docs

The user docs are `site/src/content/docs/docs/`, served at penmoss.app/docs: one page per topic (A1722), saying only what a person needs to use Penmoss (A1724). This page is the rule (A1725). The `penmoss-docs-review` skill checks a change against it, and `scripts/docs-style.mjs` (in `task lint`) catches what a script can.

## The test for every sentence

**Does someone using Penmoss need this to do something?** If not, cut it. A short page people read beats a complete one they skip.

## Cut

| Kind                          | Looks like                                                                                             | Instead                                                                                |
| ----------------------------- | ------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------- |
| History and migration         | "Commands copied before November 2026 …", "older copies", "your copy predates", "no longer", "used to" | Say what is true now. Old installs are the app's job and the release notes'.           |
| Internals                     | How sync, the `.penmoss` folder or attachments work inside; retry intervals, timeouts, caches          | Say what the person sees or does. Notebooks on Disk and Usage Data are the exceptions. |
| Reassurance                   | "nothing is lost", "stays as it is", "is fine", "you can always", "don't worry"                        | Delete it. A safe step needs no comment.                                               |
| What the screen already shows | "A badge is a coloured square …", "Drag the edge to resize", every status a thread passes through      | Name the control and what it does.                                                     |
| Repeats                       | Sync timing, the owner check or the CLI's agent permissions written out again                          | Link to the page that owns it (below).                                                 |
| Filler                        | "This page shows …", "In order to", "simply", "Note that", an example prompt in every tab              | Start with the action. One example is enough.                                          |
| Edge cases nobody meets       | What happens to a renamed notebook's old name, an option whose value is another option                 | Delete it. The reference pages keep the exit codes and errors people do meet.          |

## Keep

- Steps, in order.
- What each control, setting, command and tool does, and its default.
- Limits people act on: sizes, counts, ranges.
- Gotchas that make something fail, with the fix: GH007, ⌃ and a digit switching Spaces, a hotkey another app holds.
- Privacy and security facts: what leaves the device, where tokens are kept, what is never recorded. Usage Data keeps its full detail, as the transparency page.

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
| What works where                              | `index.mdx` (What works where)                        |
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
