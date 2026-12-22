# Development

How work on Penmoss is planned, built and checked. Setup and commands are in the [README](../README.md) and `task --list`; how the code fits together is in [`architecture.md`](architecture.md).

## Planning: The Backlog in Penmoss

The roadmap is the **Backlog** base in Ryan's Personal Penmoss notebook (folder `Penmoss/Plan`): one note per issue, keyed `PEN-<n>`, which agents reach through the Penmoss tools (W14; the `penmoss-roadmap` skill says how). Work that spans several pull requests is a project note there (Public release, Search by meaning). GitHub issues on [htxryan/penmoss](https://github.com/htxryan/penmoss/issues) are where anyone outside reports bugs and ideas, and Send feedback files there too. `task backlog:intake` copies each open one the backlog doesn't have into Triage, one way only, with a link back; it runs on Ryan's Mac, where the notebook is. The plan itself (spec, decisions, diagrams, a clickable prototype for UI work, and the tasks) is a Claude artifact, linked from the parent issue. Issues track progress. No planning or roadmap file of any kind lives in the repository. `task lint` fails on files such as `tasks/`, `plan.md`, `plan.html`, `SPEC.md` or `todo.md` (`scripts/no-plan-files.sh`, W13).

- **One issue per task.** An issue's note holds its goal, acceptance criteria, automated checks, manual checks and evidence. A large piece of work is a parent issue with sub-issues (each names it in `Parent`), each one a pull request.
- **One sub-issue per branch (W11).** Each sub-issue gets its own worktree, branch and pull request. Open the pull request as a draft once the first slice is committed, so CI runs while the work goes on. Don't build several sub-issues on one branch: it delays every review and piles up merge conflicts.
- **Flaky tests get their own issue (W11).** A test that fails at random and passes alone isn't retried into green, and isn't fixed inside an unrelated feature's branch. File an issue with the failure and fix it in its own pull request. A feature's pull request may still merge on a rerun if the flake is filed and unrelated to its change.
- **The issue owns status,** in its `State`: Triage (not yet weighed), Backlog, Todo, In Progress, In Review, Done, Canceled. A pull request that delivers a task says `Fixes PEN-<n>`, and whoever merges it sets the issue's State to Done.
- **Evidence** (test output, before and after screenshots, measurements) goes in the pull request or the issue, never in the repository: attach screenshots there. `docs/evidence/` keeps older write-ups only; its screenshots are in the history (A1478), and `task lint` refuses new ones.
- **Every pull request has a whiteboard (W15)** on app.whiteboard.build: what changed and why, with the evidence. Agents write it with the `whiteboard-pr` skill before pushing and update it on each later push.
- **Decisions** go in [`decisions.md`](decisions.md), in the same pull request as the change they explain.
- **Every pull request has a Release note (A1294).** The description's `## Release note` section (in the template) holds one line per user-facing change, `New`, `Improved` or `Fixed`, then `(Mac)` or `(Android)` if the change is only there, a colon and one sentence ending in a full stop: `Fixed (Android): The keyboard no longer hides the last line.` Write it for someone using Penmoss: what they can now do or no longer suffer, not how the code changed. Write `none` for a change nobody using Penmoss would notice: CI, tests, refactors, contributor docs. Keep the notes together: a blank line ends the section. The **Release note** check (`.github/workflows/release-note.yml`) fails until the section reads right, and runs again when the description is edited. These lines become the release notes on GitHub and in the apps (PEN-76).

## Definition of Done

**Every task:**

- Its acceptance criteria are met and checked in the running app, not only in tests.
- New tests fail without the change.
- `task check` and the E2E suite are green, with no new suppressions or skipped tests.
- The manual check is done and its evidence is linked from the issue or the pull request.
- The change stays within the task; lint and format pass.
- A user-facing change updates its page in the user docs (`site/src/content/docs/docs/`, served at penmoss.app/docs) in the same pull request, written to [`user-docs.md`](user-docs.md) and reviewed with the `penmoss-docs-review` skill, and `task site:build` passes (W9, A1215, A1725).

**Every feature:**

- It works with the rest of the app on a real notebook, on every client it touches.
- Migrations and config are accounted for, and the notebook format is raised only with a reason (`packages/git-notebook/src/layout.ts`).
- The user docs, the contributor docs in `docs/` and the decisions are updated.
- Input, auth and data handling have had a security review.
- Ryan has reviewed it before merge.

## Code style

```ts
// packages/core/src/periodic.ts
export function journalLevels(kind: PeriodKind, period: string): readonly string[] {
  return ['Journal', period.slice(0, 4), kind === 'daily' ? period.slice(5, 7) : 'Weekly'];
}
```

- Pure functions in `core`; side effects at the edges (transports, the engine's storage, the UI).
- Named exports, no default exports; kebab-case files; PascalCase React components.
- Every user action goes through the command registry, and every colour through a theme token.
- Errors are typed results across module boundaries; no silent catches.

### Styling text

Text takes its size, weight and line height from the role it plays, never from a number
(A1561). The roles and the scale under them are in `packages/ui/src/app/shell/type.css`:

| Role                         | Size, weight, line height    | For                                                            |
| ---------------------------- | ---------------------------- | -------------------------------------------------------------- |
| `page-title`                 | 32 px bold, 1.25 (24 narrow) | A page's title: Settings, Trash, Tags                          |
| `bar-title`                  | 18 px bold, 1.25             | The page's title in a bar pinned over it once it scrolls       |
| `section-head`               | 18 px bold, 1.25             | A section of a page (a Settings page's own title)              |
| `group-head`, `dialog-title` | 16 px semibold, 1.25         | A group of rows, a card's title; a dialog's or a sheet's title |
| `body`                       | 14 px, 1.5                   | Paragraphs; text that names no role of its own                 |
| `row-label`                  | 13 px semibold               | A setting's or a field's name                                  |
| `item`                       | 13 px                        | Menu items, buttons, list and table rows, tabs, toasts         |
| `sidebar-item`, `field`      | 13 px (14 and 16 on touch)   | The sidebar's rows; inputs and selects                         |
| `help`                       | 11.5 px, 1.4, muted          | What a row, a group or a panel means: help, notes, hints       |
| `meta`                       | 11.5 px, muted               | A time, a count, a path, a status                              |
| `list-head`                  | 11.5 px semibold, muted      | A list's heading: a sidebar section, a menu group, a panel's   |
| `badge`, `micro`             | 11.5 px semibold; 10.4 px    | Chips, key caps, scope markers; counts on icons and miniatures |
| `code`, `display`            | 13 px mono, 1.5; 28 px mono  | Diffs, sources, commands; a code to type somewhere else        |

- In a stylesheet, use the role's tokens: `font-size: var(--pm-text-help)`, with
  `--pm-weight-help`, `--pm-leading-help` and `--pm-color-help` where the role has them. In
  markup with nothing else to style, use its class: `<p className="t-help">`. `SettingRow`,
  `GroupHead`, menus, dialogs and toasts already do, so a new screen built from them is right.
- A one-off (a glyph, a miniature in a preview) may use a step of the scale
  (`--pm-text-xs` … `--pm-text-5xl`, `--pm-weight-semibold`, `--pm-leading-snug`).
- The note's own text (title, headings, code, the margin's symbols) uses the note scale at the end
  of `type.css` (`--pm-note-h1-size` and so on), which follows Note Font Size.
- `task lint` refuses a written-out `font-size`, `font-weight`, `line-height` or sized `font`
  shorthand outside `type.css` (stylelint's `penmoss/type-tokens`). A child is never larger or
  heavier than the heading it sits under.
- On Android, name a role from `TextRoles` (`MaterialTheme.roles.help`), the same roles on
  Material's scale, with `item`, `field`, `code`, `glyph` and `display` beside them;
  `task lint:conventions` refuses a `fontSize = N.sp` and any `MaterialTheme.typography` outside
  `TextRoles.kt`.
- On Android, `task lint` (`task lint:kotlin`, detekt with `apps/android/detekt.yml`) enforces unused code, square/dialog wrappers, size limits and generic/swallowed exceptions against a shrinking baseline, and `task lint:conventions` checks Android Kotlin source conventions (analytics tracking, dialog Title Case, `TextRoles`, wrappers, no Yjs in Kotlin, no suspending `runCatching`, no composable `graph.api` calls; PEN-412).

## Testing

| Level                | What                                                                                           | Where                                                                                     |
| -------------------- | ---------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------- |
| Unit and property    | Codec round-trips, merge cases, the engine, sorting, periodic notes                            | `packages/*/test`, `apps/*/test` (Vitest, fast-check)                                     |
| End to end           | User flows on git notebooks, offline and online, clipboard, axe                                | `apps/web/test/e2e` (Playwright)                                                          |
| Browser app          | The relay's /app signed in, every screen audited, phone and laptop                             | `apps/relay/test/e2e` (Playwright, `task relay:e2e`)                                      |
| Mac app              | Launch, edit, capture, menus, git notebooks, local agents                                      | `apps/desktop/test` (Playwright for Electron, in a VM)                                    |
| Android              | The sync engine, the bridge, shared rules, Room and Compose UI                                 | `apps/android` (JVM and Robolectric)                                                      |
| Android instrumented | Typing, drawings, search, sync off main, launch and round-trip budgets on API 37 (Pixel: jank) | `apps/android/app/src/androidTest` (headless emulator in CI, `task proof:android`, Pixel) |
| Manual               | The running app on the Mac and the Pixel                                                       | Evidence in the issue or pull request                                                     |

In `apps/web/test/e2e`, a spec is named for the feature it checks, and a ticket goes in a comment
above its tests, never in a file name (A1527). The helpers most specs need are in `support/`:
`app.ts` (errors, a note's id, its editor, a new note) and `sync.ts` (Sync Now, a second Mac, an
agent's clone). A spec that waits for git presses Sync Now rather than waiting out the push delay
(A1526), and a pause held only for the proof's video is `holdForProof` (A1528).

To see that a change to the styles changes nothing on screen, record `visual-regression.spec.ts`'s
ten screens before it with `PENMOSS_VISUAL_BASELINE=<dir> PENMOSS_VISUAL_RECORD=1`, then run it
after with the folder alone: it compares every picture byte for byte. CI has no pictures to compare
with, so there it only audits those screens' layout.

How far the tests reach (A1968):

- **Critical scenarios.** `scripts/critical.mjs` lists what must never break (S1–S14) and the tests that guard each. `task critical:check` fails when one is gone, renamed or skipped. A change that drops one names the test that now guards the scenario there.
- **Coverage.** `task coverage -- <package>` gives line and branch coverage (`task android:coverage` for the engines). `node scripts/coverage.mjs compare` shows what fell. A change may not lower a touched package's coverage by more than a point.
- **Mutation.** `task mutation -- <package>` runs Stryker on the package's critical files, by hand. A change may not lower a touched critical file's score.

## Boundaries

**Always:**

- Run `task check:changed` before each commit and `task check` before pushing (A1176). CI runs `task check` on every push, too.
- Run heavy commands (`task check`, `task check:changed`, `task e2e`) through the Taskfile, which waits for a free heavy-job slot on this Mac when the work is heavy (W12, A1175, A1224). Don't call Playwright or the whole Vitest run directly to skip the wait.
- Put a wall-clock budget (a unit test that times itself with `performance.now()`) in a `*.budget.test.ts` file beside the unit test, which keeps the correctness checks. `task check` leaves budget files out; `task budgets` runs them alone, one file at a time, and so does CI's `Performance budgets` job. A bound that only shows a call didn't hang stays a unit test and uses `Date.now()`. A budget asserts with `budget(name, value, limit)` from `scripts/budget.mjs` (Android: `Budget.kt`), which prints its `[budget]` line and records the number for CI's `perf.json`. `task scripts:test` (`scripts/budgets.test.mjs`) enforces this (A1244, A1967).
- Start a package's `vitest.config.ts` from `sharedTest()` in [`scripts/vitest-shared.mjs`](../scripts/vitest-shared.mjs): the timeouts, the budgets switch, the worker count (4 on CI, a quarter of the cores here, `PENMOSS_VITEST_WORKERS` over both) and, on a Mac, the real git ahead of Apple's `/usr/bin/git` shim on PATH (A1513). A test that runs git uses `packages/git-notebook/test/support/git.ts` for its isolated environment and bare repositories.
- Run the Mac app's Electron tests with `task desktop:test`. On a Mac they run in the test VM, never on Ryan's screen, one run at a time (W10, [`AGENTS.md`](../AGENTS.md)).
- Add codec fixtures for any new block.
- Route actions through commands and colours through tokens.

**Ask Ryan first:**

- A change to the notebook format that older clients cannot read.
- A dependency over 50 kB gzipped in the editor bundle.
- Anything that costs money (Ryan buys domains, plans and accounts).

**Never:**

- Commit secrets or tokens.
- Skip or delete failing tests to get to green.
- Send note content to third-party services other than GitHub and Cloudflare (the relay).
