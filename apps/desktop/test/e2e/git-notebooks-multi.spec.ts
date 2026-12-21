import { execFileSync } from 'node:child_process';
import { expect, test } from '@playwright/test';
import { httpHost } from '@penmoss/git-notebook/testing/git';
import {
  addNotebookPasteUrl,
  answerChecks,
  body,
  capturePage,
  checksAsked,
  gitNotebook,
  runInMainPage,
  ULID,
} from './support';
import {
  buildCliBundle,
  chooseMenu,
  cleanAll,
  closeAll,
  closeNoteWindow,
  DOC_END,
  focusMain,
  go,
  hosts,
  mac,
  newNote,
  notebookPage,
  recordOutsideTraffic,
  runId,
  section,
  start,
  syncNow,
  WINDOW,
  world,
} from './git-notebooks-support';

// T50 G3–G6 multi-notebook isolation, HTTP transport, note-window close/pagehide handoff, History Touch ID, Capture & Remove.

const RUN = runId();

test.beforeAll(() => buildCliBundle());
test.afterEach(() => closeAll());
test.afterAll(() => cleanAll());

test('two git notebooks side by side, one over HTTP; two windows, History, a tag, the Journal, and Remove', async () => {
  const w = world();
  // The other device makes the notebook and a note with two versions.
  w.cli(['notebook', 'add', `file://${w.remote}`, '--name', 'team']);
  const title = `Team plan ${RUN}`;
  const made = JSON.parse(
    w.cli(['new', title, '--text', `First line ${RUN}`, '--notebook', 'team', '--json']),
  ) as { id: string };
  w.cli(['append', made.id, '--text', `Second line ${RUN}`, '--notebook', 'team']);

  // The Mac reaches the same repository as a host serves it, over HTTP (an https:// remote's
  // shape: host, owner path, .git).
  execFileSync('git', ['-C', w.remote, 'config', 'http.receivepack', 'true']);
  const host = await httpHost(w.root, null);
  hosts.push(host);
  const launched = await start(w.config);
  const { app, page, errors } = launched;
  const traffic: string[] = [];
  recordOutsideTraffic(page, traffic);
  // This Mac's own notebook first, on a repository here.
  const own = await gitNotebook(launched, `Own ${RUN}`);

  // A repository on a host GitHub cannot be asked about: it syncs without a check, and nobody
  // is asked (D51), even with the owner check refusing everything.
  answerChecks(launched, 'refuse');
  await go(page, '/settings/git-notebooks');
  const remote = `${host.origin}/notes.git`;
  // It holds the notebook "team": Add Notebook asks no name and ends on its page (A1562).
  const settings = await addNotebookPasteUrl(page, remote);
  expect(checksAsked(launched)).toEqual([]);
  const card = settings.getByTestId('git-notebook').filter({ hasText: 'team' });
  // A1128: no Private row; the repository is shown instead.
  await expect(card.getByTestId('git-privacy')).toHaveCount(0);
  await expect(card.getByTestId('git-repository')).toContainText('127.0.0.1');
  await expect(card.getByTestId('git-status')).toHaveAttribute('data-phase', 'synced', {
    timeout: 30_000,
  });
  const notebookId = (await card.getAttribute('data-notebook-id'))!;

  // A script in the page, as an agent driving it would be, cannot remove the notebook: main
  // wants a click or a key press, then the owner check (Touch ID), which only a person can give
  // (A855). Here nobody answers it. The click on Continue a moment ago
  // may still count as a person's for a few seconds (transient activation): the script runs after it.
  answerChecks(launched, 'refuse');
  await expect
    .poll(() => runInMainPage(app, 'navigator.userActivation.isActive', false), {
      timeout: 15_000,
    })
    .toBe(false);
  const scripted = (await runInMainPage(
    app,
    `(async () => {
      const git = window.penmossDesktop.git;
      const manage = window.penmossDesktop.gitManage;
      const entry = (await git.list()).find((each) => each.name === 'team');
      return [
        typeof git.confirmPrivate,
        await manage.remove(entry.localId),
        await manage.update(entry.localId, { author: { name: 'Agent', email: 'agent@example.invalid' } }),
      ];
    })()`,
    false,
  )) as [string, ...Array<{ ok: boolean; error?: { message: string } }>];
  const [confirmPrivate, ...refused] = scripted;
  // The page has no Confirm private to call (D51).
  expect(confirmPrivate).toBe('undefined');
  // Nor set who commits (#174 review).
  expect(refused.map((answer) => answer.ok)).toEqual([false, false]);
  // Refused for want of a click or a key press, before any Touch ID.
  for (const answer of refused) {
    expect(answer.error).toEqual({
      code: 'not_confirmed',
      message: 'Not done: confirm with a click or a key press.',
    });
  }
  expect(checksAsked(launched)).toEqual([]);
  await expect(card.getByTestId('git-privacy')).toHaveCount(0);
  answerChecks(launched, 'confirm');

  // Side by side: the two notebooks' sections, each its own tree.
  await chooseMenu(app, 'app.home');
  const mine = section(page, own.name);
  const team = section(page, 'team');
  await expect(mine).toBeVisible();
  await expect(team.getByRole('link', { name: title })).toBeVisible();
  await expect(mine.getByRole('link', { name: title })).toHaveCount(0);
  const ownTitle = `Own note ${RUN}`;
  await mine.getByTestId('tree-root-drop').click();
  const ownId = await newNote(page, ownTitle, 'only in my own notebook');
  await expect(mine.getByRole('link', { name: ownTitle })).toBeVisible();
  await expect(team.getByRole('link', { name: ownTitle })).toHaveCount(0);
  // A click in the notebook's section makes it the one new notes go to (A862).
  await team.getByTestId('tree-root-drop').click();
  const teamNote = await newNote(page, `Team note ${RUN}`, 'made from the section');
  await expect(team.locator(`a[href="/notes/${teamNote}"]`)).toBeVisible();
  // And another straight after: New note knows a git note's title too (not a repeated press).
  const teamNote2 = await newNote(page, `Team second ${RUN}`, 'right after');
  await expect(team.locator(`a[href="/notes/${teamNote2}"]`)).toBeVisible();
  await expect(mine.locator(`a[href="/notes/${teamNote}"]`)).toHaveCount(0);

  // Move to Trash from the notebook's section while the other notebook's note is open, then Undo:
  // the notebook's own trash both ways (A826); the other note stays open.
  await mine.getByRole('link', { name: ownTitle }).click();
  await expect(page).toHaveURL(new RegExp(`/notes/${ownId}$`));
  await expect(page.getByTestId('note-view')).toHaveAttribute('data-ready', 'true');
  const second2 = team.getByRole('treeitem', { name: `Team second ${RUN}`, exact: true });
  await second2.click({ button: 'right' });
  await page
    .getByRole('menu', { name: `“Team second ${RUN}”` })
    .getByRole('menuitem', { name: 'Move to Trash' })
    .click();
  const toast = page.getByTestId('trashed-toast');
  await expect(toast).toContainText(`Moved “Team second ${RUN}” to Trash`);
  await expect(team.locator(`a[href="/notes/${teamNote2}"]`)).toHaveCount(0);
  await expect(page).toHaveURL(new RegExp(`/notes/${ownId}$`));
  await toast.getByTestId('trashed-undo').click();
  await expect(toast).toBeHidden();
  await expect(team.locator(`a[href="/notes/${teamNote2}"]`)).toBeVisible();
  await expect(mine.locator(`a[href="/notes/${teamNote2}"]`)).toHaveCount(0);
  // And from the note itself, in the notebook.
  await team.locator(`a[href="/notes/${teamNote}"]`).click();
  await expect(page).toHaveURL(new RegExp(`/notes/${teamNote}$`));
  await expect(page.getByTestId('note-view')).toHaveAttribute('data-ready', 'true');
  await chooseMenu(app, 'note.delete');
  await expect(toast).toContainText(`Moved “Team note ${RUN}” to Trash`);
  await toast.getByTestId('trashed-undo').click();
  await expect(page).toHaveURL(new RegExp(`/notes/${teamNote}$`));
  await expect(body(page)).toContainText('made from the section');
  await expect(team.locator(`a[href="/notes/${teamNote}"]`)).toBeVisible();

  // The git note in a window of its own: its edit goes through the main window's engine.
  await team.getByRole('link', { name: title }).click();
  await expect(page).toHaveURL(new RegExp(`/notes/${made.id}$`));
  await expect(page.getByTestId('note-view')).toHaveAttribute('data-ready', 'true');
  await expect(body(page)).toContainText(`Second line ${RUN}`);
  await expect(page.getByTestId('save-status')).toHaveAttribute('data-state', 'synced');
  const [second] = await Promise.all([
    app.waitForEvent('window'),
    chooseMenu(app, 'note.openInNewWindow'),
  ]);
  recordOutsideTraffic(second, traffic);
  await expect(second).toHaveURL(WINDOW);
  await expect(second.getByTestId('note-view')).toHaveAttribute('data-ready', 'true');
  await body(second).click();
  await second.keyboard.press(DOC_END);
  await second.keyboard.press('Enter');
  await second.keyboard.type(`From the note window #gitsecret${RUN} `);
  await expect(body(page)).toContainText(`From the note window`);
  // Closed straight after typing (PR #167, #166's loss): main has it store its last keystrokes
  // first, the main window reads them, and its engine pushes them, whole.
  await closeNoteWindow(app, second);
  await focusMain(app);
  await expect(body(page)).toContainText(`From the note window #gitsecret${RUN}`);
  await syncNow(page, 'team');
  await expect
    .poll(() => w.cli(['cat', made.id, '--notebook', 'team']))
    .toContain(`From the note window #gitsecret${RUN}`);
  // A window that goes without that hand-off (its 3 seconds ran out) keeps its last keystrokes
  // as it goes (A626); the main window merges them at once, not at the next launch, and pushes.
  await go(page, `/notes/${made.id}`);
  await expect(page.getByTestId('note-view')).toHaveAttribute('data-ready', 'true');
  await expect(body(page)).toContainText(`From the note window #gitsecret${RUN}`);
  const [third] = await Promise.all([
    app.waitForEvent('window'),
    chooseMenu(app, 'note.openInNewWindow'),
  ]);
  recordOutsideTraffic(third, traffic);
  await expect(third.getByTestId('note-view')).toHaveAttribute('data-ready', 'true');
  await body(third).click();
  await third.keyboard.press(DOC_END);
  await third.keyboard.press('Enter');
  await third.keyboard.type(`Kept as it went ${RUN}`);
  await third.evaluate(() => window.dispatchEvent(new PageTransitionEvent('pagehide')));
  // Playwright's close tears the page down with no close event for main to hold it.
  await third.close();
  await focusMain(app);
  await expect(body(page)).toContainText(`Kept as it went ${RUN}`);
  await syncNow(page, 'team');
  await expect
    .poll(() => w.cli(['cat', made.id, '--notebook', 'team']))
    .toContain(`Kept as it went ${RUN}`);

  // Rename the tag in the notebook: an edit of each of its notes, on this Mac.
  await go(page, `/notes/${made.id}`);
  const tags = page.getByTestId('tag-pane');
  await tags.getByRole('button', { name: `Rename #gitsecret${RUN}` }).click();
  await tags
    .getByRole('textbox', { name: `New name for #gitsecret${RUN}` })
    .fill(`gitrenamed${RUN}`);
  await tags.getByRole('button', { name: 'Rename', exact: true }).click();
  // The sidebar's rename is the Tags page's: its toast says what changed and offers Undo (A1508).
  await expect(page.getByTestId('tag-done-toast')).toContainText(
    `Renamed #gitsecret${RUN} to #gitrenamed${RUN} in 1 note.`,
  );
  await expect(body(page)).toContainText(`#gitrenamed${RUN}`);

  // History: the notebook's commits; Restore brings the CLI's first version back (A858).
  await body(page).click();
  await page.keyboard.press(mac ? 'Meta+Alt+Shift+KeyH' : 'Alt+Shift+KeyH');
  const history = page.getByTestId('history-panel');
  await expect(history).toBeVisible();
  const versions = history.getByRole('list', { name: 'Versions' }).getByRole('button');
  await expect.poll(() => versions.count()).toBeGreaterThanOrEqual(3);
  await versions.last().click();
  await expect(history.getByTestId('history-diff')).toContainText(`First line ${RUN}`);
  await history.getByRole('button', { name: 'Restore This Version' }).click();
  await expect(history.getByTestId('history-status')).toContainText('as a new change');
  // Touch ID first, naming the note, as Android's BiometricPrompt does (A901).
  expect(checksAsked(launched).at(-1)).toContain('restore an earlier version');
  await expect(body(page)).not.toContainText(`Second line ${RUN}`);
  // The History tab of the note's panel (T51, A936), over the text: beside the sidebar, a 1200 px
  // window's note pane is under 60rem, too narrow for the panel beside it (T53 item 9, A985).
  await expect(page.locator('.note-columns')).toHaveAttribute('data-over', '');
  await page.getByTestId('note-panel-close').click();
  await expect(history).toHaveCount(0);
  await syncNow(page, 'team');
  await expect
    .poll(() => w.cli(['cat', made.id, '--notebook', 'team']))
    .not.toContain(`Second line ${RUN}`);

  // The Primary Notebook is this Mac's choice (A827; PEN-146: All Notebooks' one picker): today's
  // note goes to the notebook.
  await go(page, '/settings/git-notebooks');
  await page.getByTestId('git-primary-picker').selectOption(notebookId);
  await go(page, `/settings/git-notebooks/${notebookId}`);
  await expect(page.getByTestId('git-primary-chip')).toBeVisible();
  await chooseMenu(app, 'app.home');
  await chooseMenu(app, 'journal.today');
  await expect(page).toHaveURL(ULID);
  const dailyId = ULID.exec(new URL(page.url()).pathname)![1]!;
  await chooseMenu(app, 'app.home');
  await expect(
    team.locator(`a[href="/notes/${dailyId}"]`),
    'today’s note is in the notebook',
  ).toBeVisible();
  await expect(mine.locator(`a[href="/notes/${dailyId}"]`)).toHaveCount(0);

  // Quick capture names its notebook and lets it be changed, as Android's sheet does (A888,
  // A914): it starts on the Journal notebook picked here, and goes where it is set.
  await app.evaluate(() =>
    (
      globalThis as unknown as { penmossDesktop: { showCapture(): void } }
    ).penmossDesktop.showCapture(),
  );
  const capture = await capturePage(app);
  const into = capture.getByTestId('capture-into');
  await expect(into).toHaveValue(notebookId);
  await expect(into.locator('option')).toHaveCount(2);
  const other = await into
    .locator('option')
    .evaluateAll(
      (options, id) => options.map((o) => (o as HTMLOptionElement).value).find((v) => v !== id)!,
      notebookId,
    );
  await into.selectOption(other);
  await expect(into).toHaveValue(other);
  await into.selectOption(notebookId);
  await capture.getByRole('radio', { name: 'New Note in Inbox' }).check();
  await capture.getByTestId('capture-text').fill(`Captured into team ${RUN}\nfrom the hotkey`);
  await capture.getByTestId('capture-text').press('Control+Enter');
  await expect
    .poll(() =>
      app.evaluate(
        () =>
          (
            globalThis as unknown as {
              penmossDesktop: { captureWindow(): { isVisible(): boolean } | null };
            }
          ).penmossDesktop
            .captureWindow()
            ?.isVisible() ?? false,
      ),
    )
    .toBe(false);
  // The capture reaches the notebook's engine on its own time: a Sync now that ran before it
  // leaves it for the next push (60 s), so Sync now again until the branch has it.
  await expect
    .poll(
      async () => {
        await syncNow(page, 'team');
        return w.files().some((path) => path.endsWith(`Captured into team ${RUN}.md`));
      },
      { timeout: 30_000 },
    )
    .toBe(true);

  // Remove with an edit not pushed yet: it says what would be lost and offers to push first.
  await go(page, `/notes/${made.id}`);
  await expect(page.getByTestId('note-view')).toHaveAttribute('data-ready', 'true');
  await body(page).click();
  await page.keyboard.press(DOC_END);
  await page.keyboard.type(` not pushed yet ${RUN}`);
  await expect(body(page)).toContainText(`not pushed yet ${RUN}`);
  await notebookPage(page, 'team');
  await card.getByTestId('git-remove').click();
  const removing = card.getByTestId('git-remove-confirm');
  await expect(removing).toContainText('not pushed yet: removing now loses');
  await removing.getByTestId('git-remove-push').click();
  await expect(card.getByTestId('git-status')).toHaveAttribute('data-phase', 'synced', {
    timeout: 30_000,
  });
  await expect(card.getByTestId('git-status')).not.toContainText('waiting');
  await expect
    .poll(() => w.cli(['cat', made.id, '--notebook', 'team']))
    .toContain(`not pushed yet ${RUN}`);
  // Everything pushed: Touch ID at once; this Mac's copy goes, the repository keeps it all.
  await card.getByTestId('git-remove').click();
  // Back to the list, with the other notebook alone.
  await expect(settings.getByTestId('git-notebook-row')).toHaveCount(1);
  expect(checksAsked(launched).at(-1)).toBe(
    'remove the git notebook at 127.0.0.1/notes from this Mac',
  );
  // Every git call went to the host the Mac was given.
  expect(host.requests.length).toBeGreaterThan(0);
  await expect
    .poll(() => page.evaluate(async () => (await indexedDB.databases()).map((db) => db.name ?? '')))
    .not.toEqual(expect.arrayContaining([`penmoss-git-${notebookId}`]));
  await chooseMenu(app, 'app.home');
  await expect(section(page, 'team')).toHaveCount(0);
  expect(w.files().some((path) => path.endsWith(`${title}.md`))).toBe(true);

  const sent = traffic.join('\n');
  for (const secret of [
    notebookId,
    made.id,
    teamNote,
    dailyId,
    title,
    `First line ${RUN}`,
    teamNote2,
    `gitsecret${RUN}`,
    `gitrenamed${RUN}`,
    `not pushed yet ${RUN}`,
    `Captured into team ${RUN}`,
    ownId,
    w.remote,
    own.remote,
  ]) {
    expect(sent, secret).not.toContain(secret);
  }
  expect(errors).toEqual([]);
});
