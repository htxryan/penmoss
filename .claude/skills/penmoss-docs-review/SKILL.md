---
name: penmoss-docs-review
description: Review a change to Penmoss's user docs (site/src/content/docs/docs/, penmoss.app/docs) the way Ryan reads them, lean and with no noise - every sentence something a person needs to use Penmoss; no history or migration notes, internals, reassurance, filler, repeats, tours of the screen (what a menu, toolbar, pane or Settings page holds), layout trivia or power-user extras; steps, tables and short bullets; one owner per fact; anchors, links and the site tests intact. Use whenever a pull request touches the user docs, when asked to review, tidy, trim or clean up the docs, and as part of penmoss-review's docs check.
---

# Reviewing a change to the user docs

Ryan wants the user docs lean: only what someone needs to use Penmoss, and nothing else. Review like an editor cutting, not a writer adding. The rules are in [`docs/user-docs.md`](../../../docs/user-docs.md); read them each time, since this skill is only the procedure. The decisions behind them are A1722 (one page per topic, tables and lists), A1724 (only what a person needs) and A1726 (never a tour of the screen).

## What you're reviewing

- **The change:** `git diff origin/main...HEAD -- site/src/content/docs/docs/` (or `gh pr diff <n>`), and what it was for: the Linear issue, or the app change it documents.
- **The whole page**, not only the changed lines: a new paragraph may now repeat one above it, or belong on another page.
- **A whole-docs sweep**, when asked to clean up the docs: every page, in the sidebar's order.

## Steps

1. **Run the lint:** `node scripts/docs-style.mjs` (also in `task lint`). It catches the banned phrases and over-long paragraphs. Fix those first; the rest is judgment.
2. **Read every changed sentence and ask the test** in `docs/user-docs.md`: does someone using Penmoss need this to do something they couldn't work out from the screen? Check it against each row of the Cut table: history and migration, internals, reassurance, what the screen already shows, a tour of the screen, layout and window trivia, power-user extras, pointers that add nothing, repeats, filler, edge cases nobody meets. Open the screen it describes, or its code, and cut every sentence that only says what is on it: a menu's items, a toolbar's buttons, a pane's contents, a Settings page's rows.
3. **Check what it keeps:** the steps are complete and in order, a setting it names says what it does and its default, limits and failure gotchas have their fix, and no privacy or security fact was cut.
4. **Check ownership** against Who Owns What: a fact written out where another page owns it becomes a link to that page's section.
5. **Check the shape:** numbered steps, tables for choices, short bullets, the action first, UI names bold in Title Case as on screen, every platform the feature reaches (Mac, Android, browser, CLI, MCP) covered or said not to apply.
6. **Check the mechanics:**
   - Every link resolves: `task site:build` fails on a broken internal one.
   - A renamed or removed heading: `git grep '#<anchor>'` across the repository, since the apps link to sections.
   - A moved page has a redirect in `site/astro.config.mjs`; a new page has its sidebar entry.
   - `task site:test` passes, and any test changed to follow the docs still checks what it was for.
7. **Check the pull request:** the app change and its docs in the same pull request (A1215), and a `## Release note` that reads for someone using Penmoss.

## Reporting

List the findings, most words saved first. For each: the page and line, the exact text in quotes, which rule it breaks (the Cut row, Keep, Who Owns What, Shape or a mechanic), and the replacement: the shorter wording, the link to the owner, or "delete". Say "none" for a step that passes. When asked to fix, apply the cuts, then rerun steps 1 and 6.
