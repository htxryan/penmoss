---
name: penmoss-linear-cleanup
description: Clear finished Linear issues out of the Penmoss team (PEN) when the workspace hits Linear's free issue limit, or when Ryan asks to clean up Done or Canceled issues - export every finished issue (description, comments, metadata, pictures) into notes in his Personal Penmoss notebook (Penmoss/Linear Archive), check the archive against Linear, then delete the issues in Linear through Claude in Chrome. Use when save_issue fails with "exceeded the free issue limit", or Ryan says to delete, clear out, archive or clean up finished Linear issues.
---

# Clearing finished Linear issues

Linear's free plan caps the workspace's issues, and `save_issue` then fails with "You've exceeded the free issue limit". The cure is to delete finished issues, after keeping their content in Ryan's Personal notebook. First run: 9 Dec 2026, 277 issues (251 Done, 26 Canceled).

The Linear MCP can't delete or archive an issue. Export with the MCP, import with the Penmoss CLI, and delete in Linear's own UI through Claude in Chrome.

Work in the session's scratchpad (`$S` below is `<scratchpad>/linear-archive`), never in the repository.

## 1. List the finished issues

`list_issues` with `team: "PEN"`, `fields: ["id"]`, `limit: 250`, once each for `state: "Done"`, `"Canceled"` and `"Duplicate"`. Follow `cursor` while `hasNextPage` is true: Done passed 250 on the first run. Write the numbers to `$S/all.txt`, one per line, and split them into batches of about 56 (`split -l 56 all.txt batch-`).

## 2. Export, one subagent per batch

Run the batches in parallel, as read-only `general-purpose` subagents (`model: "sonnet"`, in the background). Each calls only `get_issue` (`includeRelations: true`) and `list_comments` (every page) and writes `$S/out/PEN-<n>.md` in this shape:

- line 1: the title alone; line 2 blank;
- a two-column table: Issue (`[PEN-n](url)`), Status, Labels, Priority, Estimate, Project, Parent, Related, Created, Completed, Links (attachments as `[title](url)`), with `none` for an empty field;
- `## Description`: verbatim, never summarised; `(none)` if empty;
- `## Comments`: `### <author> · <date>` and the body verbatim, oldest first; `(none)` if there are none;
- pictures: the k-th `uploads.linear.app` URL in the file, in order, downloaded with `curl` straight after `get_issue` or `list_comments` (the signed URLs last five minutes) to `$S/out/img/PEN-<n>-<k>.<ext>`, checked with `file` to be an image, not an error page. Leave the links in the file: the import puts each picture in its link's place.

Tell them "copy, never retype": the first run's exporters copied some long comments by hand and dropped one.

## 3. Check the export

- Every number in `all.txt` has a file, none extra, every file has a Status row and `## Description`.
- One more read-only subagent compares a sample with Linear word for word and fixes the files: every issue an exporter said it copied by hand, plus 10 at random. If it finds more than one or two slips, check every issue in that batch.

## 4. Import into the notebook

```bash
bash .claude/skills/penmoss-linear-cleanup/import.sh "$S"
```

It makes `Penmoss/Linear Archive/Done` and `/Canceled` in the `personal-agent` clone (Ryan's Personal notebook), creates one note per file titled `PEN-<n>: <title>`, and syncs once. `place_pictures.py` attaches each picture and puts it where its Linear link was (a markdown image or Linear's `<linear-image>` line), so no dead link is left; run it alone, with the note's id, for a picture fetched later. It keeps a log, so running it again skips what is in. Count the result with `penmoss ls --recent --limit 500 --notebook personal-agent | grep -oE 'PEN-[0-9]+:' | sort -u | wc -l`: a folder's `ls` stops at 200.

## 5. Check nothing open goes with them

`list_issues` for the `unstarted`, `started`, `backlog` and `triage` state types with `fields: ["id", "parentId"]`. No open issue may have a finished parent: deleting a parent deletes its sub-issues. If one does, ask Ryan before going on.

## 6. Delete in Linear, in Chrome

Read the `chrome-browser` skill first; open a new tab.

1. Open `https://linear.app/redhale/team/PEN/all`. In display options (the sliders icon), choose List, set Completed issues to All and turn on Show sub-issues. Note what you changed.
2. Filter (the funnel icon, type "Status") to Status: Done.
3. Expand the group, hover a row, press `x`, then `⌘A`.
4. **Check the count in the selection bar.** `⌘A` also selects a parent shown greyed for context (PEN-172 on the first run): click its checkbox off until the count equals the status's count.
5. Actions, type "Delete", choose Delete issues. The dialog says how many, plus any sub-issues it takes with them; those must be finished ones (on the first run, Canceled sub-issues of Done parents). It says deleted issues stay in Recently deleted for 30 days.
6. Confirm, then repeat from step 2 for Canceled (and Duplicate).
7. Clear the filter and put the display options back as they were. Close the tab.

A deleted issue stays readable through `get_issue` and `list_comments` for those 30 days, with fresh picture links: a picture the export missed can still be fetched and placed then.

## 7. Report

Where the archive is and how many notes it has, how many issues were deleted and that Linear keeps them for 30 days, anything the checks fixed, and any issue filed now that there is room.
