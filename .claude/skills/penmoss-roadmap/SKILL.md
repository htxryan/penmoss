---
name: penmoss-roadmap
description: Read and change the Penmoss roadmap and backlog, which live in Penmoss itself - one note per issue (PEN-<n>) in Ryan's Personal notebook, folder Penmoss/Plan, tracked by the Backlog base and its kanban Board - with each plan in a Claude artifact. Use when Ryan asks what's on the roadmap or what's next, wants the backlog or board reviewed or tidied, wants an idea, feature, bug or chore added to the roadmap, backlog or Triage, hands over a note whose items should become issues, or when you need to read an issue, comment on it or move it (start work, open a pull request, merge), even if he never says "roadmap" or "backlog".
---

# The Penmoss Roadmap

The roadmap is a folder of notes in Penmoss: **Personal** notebook, folder `Penmoss/Plan`. One note per issue, and the **Backlog** base there shows them as a board and as tables. Every plan is a Claude artifact, linked from its parent issue or project. Nothing else holds the roadmap. The repository has no plan, task list or roadmap file, and `scripts/no-plan-files.sh` fails `task lint` if one appears (W13, W14 and D66 in `docs/decisions.md`). The working rules are in `docs/development.md` (Planning).

Reach it through the Penmoss MCP tools (`search_notes`, `read_note`, `query_base`, `create_note`, `set_properties`, `move_note`, `append_to_note`, `replace_text`), passing `notebook: "Personal"` where a tool asks for one. Without the MCP, the same commands are in the CLI: `/Applications/Penmoss.app/Contents/MacOS/Penmoss --penmoss-cli <command> --notebook personal-agent` (`--help` lists them). Never read or edit the notebook's files on disk.

## Where Things Live

| What                                                 | Where                                                                                                                                                                                                |
| ---------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| How the folder works, for people                     | The note `Penmoss Plan` in `Penmoss/Plan`. Keep it in step with this skill.                                                                                                                          |
| Every issue and project                              | The `Backlog` base. Views: **Board** (kanban by State), Triage, Backlog, By Project, Blocked, Done, Projects, All.                                                                                   |
| Open issues                                          | `Penmoss/Plan/Issues/`, one note each, tagged `penmoss/issue`. The folder auto-assigns the next `PEN-<n>` key on creation; keep the title plain (no `PEN-<n>:` prefix).                              |
| Finished and dropped issues                          | `Penmoss/Plan/Done/` and `Penmoss/Plan/Canceled/` (duplicates too).                                                                                                                                  |
| Work across several pull requests                    | A project note in `Penmoss/Plan/Projects/`, tagged `penmoss/project`. It links the plan, and its issues name it in `Project`.                                                                        |
| A plan (spec, decisions, diagrams, prototype, tasks) | A Claude artifact. The parent issue or project links to it in a `**Plan:** [<title>](<artifact url>)` line near the top, and each sub-issue links its task's anchor (`…/artifact/<id>#t3`).          |
| Public intake                                        | GitHub issues on `htxryan/penmoss`, from people outside and from Send feedback (label `in-app feedback`). `task backlog:intake` copies them into Triage (below). Don't file roadmap items on GitHub. |
| Evidence                                             | In the pull request, or as a comment on the issue.                                                                                                                                                   |
| Old history                                          | Closed GitHub issues and pull requests in `htxryan/penmoss-private`. A bare `#n` in an older decision or doc means penmoss-private's issue or PR.                                                    |

## An Issue Note

The body is the issue: for an idea, what and why; for work ready to build, the goal, acceptance criteria, automated checks, manual checks and evidence. Its last section is `## Comments`, oldest first, each one a heading `### <Name> · <ISO time>` with the text under it. Its properties:

| Property          | What it holds                                                                                                                                                               |
| ----------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Key (`file.key`)  | Auto-assigned by `Penmoss/Plan/Issues/` (`PEN-1`, `PEN-2`, …) and kept permanently when moved to `Done/` or `Canceled/`. Mentioning `PEN-<n>` in any note auto-links to it. |
| State             | See below.                                                                                                                                                                  |
| Kind              | `Feature`, `Improvement`, `Bug` or `Chore`.                                                                                                                                 |
| Priority          | `Urgent`, `High`, `Medium` or `Low`; empty counts as Medium.                                                                                                                |
| Rank              | A number: the order within a priority, lowest first. Empty sorts last.                                                                                                      |
| Project           | The project note's title.                                                                                                                                                   |
| Parent            | The parent issue, as `PEN-<n>`.                                                                                                                                             |
| Labels            | `in-app feedback` (filed from Send feedback), `Migrated` (came from GitHub), `platform:mac`, `platform:android`, `platform:web`.                                            |
| Blocked           | Ticked: waiting on Ryan or on something outside the issue, with a comment saying what.                                                                                      |
| Blocked By        | Issues that must finish first, as `PEN-<n>`.                                                                                                                                |
| Related           | Other issues worth reading with this one, as `PEN-<n>`.                                                                                                                     |
| Opened, Completed | Dates (`YYYY-MM-DD`).                                                                                                                                                       |
| PR                | The pull request that delivers it, as its address.                                                                                                                          |
| Source            | Where it came from, when that is outside the notebook: a GitHub issue's address.                                                                                            |

| State       | Meaning                               | Who moves an issue here                 |
| ----------- | ------------------------------------- | --------------------------------------- |
| Triage      | An idea or report, not yet weighed.   | Agents file new items here; the intake. |
| Backlog     | Accepted, to do one day, not started. | Ryan, or an agent when he asks.         |
| Todo        | Next up.                              | Ryan only.                              |
| In Progress | Being built on a branch.              | The session building it.                |
| In Review   | The pull request is open.             | The session building it.                |
| Done        | Merged.                               | The session that merged it.             |
| Canceled    | Dropped.                              | Ryan, or an agent when he asks.         |
| Duplicate   | Same as another issue; say which.     | Ryan, or an agent when he asks.         |

## Rules

- **New items go to Triage.** When Ryan says "add it to the backlog" or "put it on the roadmap", he means Triage, unless he names the Backlog state itself.
- **Never set Todo, In Progress, In Review or Done** on an issue you aren't building yourself, and never untick `Blocked`.
- **Ask before** canceling an issue or marking it a duplicate, and before rewriting an issue someone else wrote. Read the note before you edit it, and change the part (`replace_text`, `update_section`) rather than the whole body.
- **A new item gets enough detail to understand it, and no more.** Write the idea, why it fits Penmoss and the open questions. Leave out the plan: no task breakdown, no acceptance criteria, no design. Planning happens later, in an artifact.
- **Plans go only in artifacts.** Don't write planning files into the repository, not even in a scratch folder inside it.
- **No secrets or tokens** in an issue.
- **Pass `pull: true`** on your first read of a turn, so you see what Ryan changed on his phone or Mac.

## Read an Issue

`read_note` accepts `PEN-<n>` directly (or `search_notes` for `PEN-<n>`). Its comments are in the note. For its sub-issues or its blockers, query the base's All view and match `Parent` or `Blocked By`.

## Review the Roadmap

1. **Copy what's new on GitHub:** `task backlog:intake` (below).
2. **Read the board:** `query_base` on the `Backlog` base, view `Board`, for what's moving; then the views `Blocked`, `Backlog`, `Triage` and `Projects`. Each row carries the properties above, so open a note only for what Ryan asked about. To see a plan, read its artifact with the Artifact tool, never by fetching the page.
3. **Report briefly.** Lead with what's moving (In Review, In Progress, Todo, Blocked and why). Then what's queued (Backlog by priority and rank, grouped by project), then what's waiting in Triage, newest first, with any new GitHub intake called out. Then the loose ends, for example:
   - possible duplicates;
   - Backlog items with no priority;
   - sub-issues with no `Parent`, or not in their parent's project;
   - a parent or project whose sub-issues are all Done but which is still open;
   - a Done or Canceled issue still in `Issues/`, or an open one outside it;
   - In Progress with nothing changed in two weeks;
   - Triage items older than two weeks.
4. **Recommend a next step** if he asked what's next: the order you'd pick and why, based on `Blocked By`, priority, rank, and what unblocks the most.
5. **Fix nothing on your own.** List the changes you'd make, such as moving issues, setting parents or closing finished parents, and make them only once Ryan says yes.

## Add an Issue

1. **Check for a duplicate:** `search_notes` with the idea in your own words (it searches by meaning), in the Personal notebook. Finished and canceled issues are found too. If one exists, show it and ask whether to add a comment to it instead.
2. **Write the body:**
   - **An idea or a feature** (`Feature`, or `Improvement` for a change to something that exists) starts with a line saying where it came from, then has `## The Idea` (what changes for the user), `## Why It Fits Penmoss` (the code, decisions or issues it builds on) and `## Questions for Triage`. A placeholder can be only a few lines.
   - **A bug** (`Bug`) has what happened, steps to reproduce, where, the version and the system.
   - **A chore or an internal fix** is a `Chore`.
   - **Work that is ready to build** has `## Goal`, `## Acceptance Criteria`, `## Automated Checks`, `## Manual Checks` and `## Evidence`. Use it only when Ryan says the item is ready and agreed. It still goes to Triage unless he names another state.
3. **Create it:** `create_note` in `Penmoss/Plan/Issues` with a plain title (no `PEN-<n>:` prefix — the folder's `PEN` counter assigns the next key automatically and returns it) and the tag `penmoss/issue`, then `set_properties`: `State: Triage`, `Kind`, `Opened` (today), and `Priority`, `Project`, `Parent`, `Related` or `Labels` when you know them. A title names the outcome, as in "Searchable images: find notes by the text inside their pictures".
4. **Report** each new issue by its assigned `PEN-<n>` key and title, with its state and kind. Several items Ryan asks for together are one issue each, unless he asks for them combined.

## File a Note's Items

When Ryan hands over a note (a feedback list, roadmap ideas) and asks to capture, file or triage its items:

1. Read the note. One top-level list item is one issue; nested bullets stay inside their parent's issue. Skip empty items and a title line.
2. Add each as above. Start its body with "From Ryan's note [[<note title>]] (<date>), item <n>." Keep Ryan's wording and add nothing he didn't ask for; put real doubts under Questions for Triage.
3. A picture in an item belongs in that item's issue: copy its `![…](attachments/…)` link into the body when the note is in the Personal notebook; from another notebook, `read_attachment` it and `attach_file` it to the issue. If a picture can't be carried over, say which issue lacks which picture.
4. Write each issue back into the note: start the item's bullet with `PEN-<n>` (which auto-links to the issue), one `replace_text` per bullet.
5. Report each new issue, grouped by note, and name anything not done.

## Move an Issue

Set `State` with `set_properties`, and keep the rest in step:

- **Starting work:** `In Progress`.
- **Pull request open:** `In Review`, and `PR` to its address. The pull request's description says `Fixes PEN-<n>`.
- **Merged:** `Done`, `Completed` to today, then `move_note` to `Penmoss/Plan/Done`. When the last sub-issue of a parent is Done, say so; Ryan closes parents and projects.
- **Canceled or Duplicate** (once Ryan says so): the state, `Completed` to today, a comment saying why or which issue it repeats, then `move_note` to `Penmoss/Plan/Canceled`.
- **Blocked:** tick `Blocked` and add a comment saying what it waits on.

## Comment on an Issue

`append_to_note` under the heading `Comments`: `### Claude · <ISO time>`, a blank line, then the text. A note with no comments yet has no such heading: append `## Comments` and the comment at the end of the note. Evidence that isn't in the pull request goes here.

## Copy New GitHub Issues In

`task backlog:intake` (in the repository; `-- --dry-run` only lists them) copies each open issue on `htxryan/penmoss` that the backlog doesn't have into Triage: the title, the body under a link back, `Kind` from a `bug` or `feature request` label, `Priority` from `P1`–`P4`, `in-app feedback` as a label, and the issue's address as `Source`, which is how a second run knows it. One way only: reply on GitHub, and close the GitHub issue there when its copy is Done or Canceled.

## Plan an Item

Planning isn't this skill's job. When Ryan wants to plan an item, plan it with him as an artifact (the `workflow-define-and-plan` skill's flow), then:

- the parent issue, or a new project note for multi-PR work, links the artifact in a `**Plan:** [<title>](<artifact url>)` line near the top of its body;
- each task becomes a sub-issue (the ready-to-build shape, `Parent` set), linking its task's anchor.

`workflow-*` skills that say "GitHub issues" mean these issues here (W14). When the plan changes, update the artifact first: re-read the live version, merge, and republish to the same URL.
