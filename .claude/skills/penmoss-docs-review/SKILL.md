---
name: penmoss-docs-review
description: Review or cut Penmoss's user docs (site/src/content/docs/docs/, penmoss.app/docs) the way Ryan reads them, brutally lean - a sentence stays only if someone would be stuck without it; nothing found by trying, nothing few people meet; no history or migration notes, internals, reassurance, filler, repeats, tours of the screen (what a menu, toolbar, pane or Settings page holds), layout trivia or power-user extras; steps, tables and short bullets; one owner per fact; anchors, links and the site tests intact. Use whenever a pull request touches the user docs, when asked to review, tidy, trim or clean up the docs, and as part of penmoss-review's docs check.
---

# Reviewing a change to the user docs

Ryan wants the user docs brutally lean: only what someone can't find out any other way. He has sent pages back three times (A1724, A1726, A1728) for sentences a softer editor kept because they were true, or might help someone. That is not the bar. The bar is: **would someone be stuck without this sentence?** If they could see it on screen, find it by trying, read it in the app's own message, or never meet the situation at all, it goes. When in doubt, cut. Cut first, and justify each sentence you keep; never the other way round.

The rules are in [`docs/user-docs.md`](../../../docs/user-docs.md); read them each time, since this skill is only the procedure.

Sentences Ryan called "pure valueless cruft", all true and all cut:

- "Choose **Done** to put the drawing in the note; on Android, the back gesture does the same." (found by trying it)
- "Point at a block and drag its handle (⠿) to move it." (found by trying it)
- "If ⌃ and a digit switch Spaces on your Mac, rebind them in **Keyboard Shortcuts**." (few people meet it)
- "A note saved by a newer version of Penmoss opens read-only until you update." (few people meet it, and the app says so)
- "In a window 700 points wide or narrower, the strip becomes a **Tabs** button." (layout trivia)
- "A note's ⋮ menu has **View Metadata**, **Comments**, **Version History** …" (a tour of the screen)
- "**Settings → Storage** shows the space **Files and Pictures in Notes** … take" (a tour of the screen)
- "`penmoss://capture` opens Quick capture." and checking the download's SHA-256 (power-user extras)
- "Headings 4 to 6 are in the command palette." (a pointer that adds nothing)

## What you're reviewing

- **The change:** `git diff origin/main...HEAD -- site/src/content/docs/docs/` (or `gh pr diff <n>`), and what it was for: the issue (`PEN-<n>`), or the app change it documents.
- **The whole page**, not only the changed lines: a new paragraph may now repeat one above it, or belong on another page.
- **A whole-docs sweep**, when asked to clean up the docs: every page, in the sidebar's order.

## Steps

1. **Run the lint:** `node scripts/docs-style.mjs` (also in `task lint`). It catches the banned phrases and over-long paragraphs. Fix those first; the rest is judgment.
2. **Read every sentence on the page and ask the test:** would someone be stuck without it, with no other way to find it out? Most sentences fail. Check it against each row of the Cut table: found by trying it, a tour of the screen, situations few people meet, layout trivia, power-user extras, history, internals, reassurance and filler, repeats and pointers. Open the screen it describes, or its code: if the screen or a try answers it, cut it.
3. **Check what it keeps:** only the Keep list in `docs/user-docs.md` (setting up, what people type, hidden keys, errors people meet with their fix, privacy and security). The steps are complete and in order, and no privacy or security fact was cut.
4. **Check ownership** against Who Owns What: a fact written out where another page owns it becomes a link to that page's section.
5. **Check the shape:** numbered steps, tables for choices, short bullets, the action first, UI names bold in Title Case as on screen, and a platform difference only where it changes what someone does.
6. **Check the mechanics:**
   - Every link resolves: `task site:build` fails on a broken internal one.
   - A renamed or removed heading: `git grep '#<anchor>'` across the repository, since the apps link to sections.
   - A moved page has a redirect in `site/astro.config.mjs`; a new page has its sidebar entry.
   - `task site:test` passes, and any test changed to follow the docs still checks what it was for.
7. **Check the pull request:** the app change and its docs in the same pull request (A1215), and a `## Release note` that reads for someone using Penmoss.

## Reporting

List the findings, most words saved first. For each: the page and line, the exact text in quotes, which rule it breaks (the Cut row, Keep, Who Owns What, Shape or a mechanic), and the replacement: the shorter wording, the link to the owner, or "delete". Say "none" for a step that passes. When asked to fix, apply the cuts, then rerun steps 1 and 6.
