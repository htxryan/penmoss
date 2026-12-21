import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import {
  addNotebookPasteUrl,
  body,
  checksAsked,
  firstRunName,
  firstRunPasteUrl,
  launch,
  ULID,
} from './support';
import {
  buildCliBundle,
  chooseMenu,
  cleanAll,
  closeAll,
  gitNotebookCount,
  go,
  newNote,
  notebookPage,
  opened,
  recordOutsideTraffic,
  runId,
  section,
  start,
  syncNow,
  world,
} from './git-notebooks-support';

// T50 G3–G6 git notebook lifecycle, CLI interop, agent undo, commit identity, closing sync & legacy migration.

const RUN = runId();

test.beforeAll(() => buildCliBundle());
test.afterEach(() => closeAll());
test.afterAll(() => cleanAll());

test('a notebook made on the Mac, notes and the Journal in it, synced on quit, nothing leaving the app', async () => {
  const w = world();
  const launched = await start(w.config);
  const { app, page, errors } = launched;
  const traffic: string[] = [];
  recordOutsideTraffic(page, traffic);

  // The first run's Paste a URL (T59, A1030; First Run C): GitHub cannot be asked about a
  // repository on this machine, so it syncs without a check and nobody is asked (D51); it holds
  // no notebook yet, so Name Your Notebook. Then the app opens on the notebook.
  await firstRunPasteUrl(page, `file://${w.remote}`);
  const name = `Mac notes ${RUN}`;
  await firstRunName(page, name);
  await expect(section(page, name)).toBeVisible({ timeout: 30_000 });
  await chooseMenu(app, 'app.gitNotebooks');
  await expect(page).toHaveURL('app://penmoss/settings/git-notebooks');
  const settings = page.getByTestId('git-notebooks-settings');
  expect(checksAsked(launched)).toEqual([]);
  await settings.getByTestId('git-notebook-row').filter({ hasText: name }).click();
  const card = settings.getByTestId('git-notebook').filter({ hasText: name });
  await expect(card.getByTestId('git-status')).toHaveAttribute('data-phase', 'synced', {
    timeout: 30_000,
  });
  // No privacy line of any kind (D61).
  await expect(card.getByTestId('git-privacy')).toHaveCount(0);
  await expect(card.getByTestId('git-confirm-private')).toHaveCount(0);
  const notebookId = (await card.getAttribute('data-notebook-id'))!;
  expect(w.files()).toContain('.penmoss/notebook.json');

  // The app is the notebook's (A828, T59): no sign-in banner, no personal section.
  await chooseMenu(app, 'app.home');
  await expect(section(page, name)).toBeVisible();
  await expect(page.locator('[data-testid="source-section"][data-source="personal"]')).toHaveCount(
    0,
  );
  await expect(page.getByTestId('sign-in-banner')).toHaveCount(0);

  // The CLI, another device, joins; the notebook's daily template is set there (A827).
  w.cli(['notebook', 'add', `file://${w.remote}`, '--name', 'nb']);
  w.cli(['settings', 'template.daily', `## Plan for the day ${RUN}`, '--notebook', 'nb']);
  await syncNow(page, name);

  // A note from the Mac, pushed after Sync now.
  await go(page, '/');
  const title = `Plan ${RUN}`;
  const noteId = await newNote(page, title, `Secret words ${RUN}`);
  await expect(page.getByTestId('save-status')).toHaveAttribute(
    'data-state',
    /local|syncing|synced/,
  );

  // Today's note made on both while apart: the same note, with the template once (A820).
  const cliDaily = JSON.parse(w.cli(['daily', '--notebook', 'nb', '--no-sync', '--json'])) as {
    id: string;
  };
  await chooseMenu(app, 'journal.today');
  await expect(page).not.toHaveURL(new RegExp(noteId));
  await expect(page).toHaveURL(ULID);
  const dailyId = ULID.exec(new URL(page.url()).pathname)![1]!;
  expect(dailyId).toBe(cliDaily.id);
  await syncNow(page, name);
  w.cli(['notebook', 'sync', 'nb']);
  await syncNow(page, name);
  await expect.poll(() => w.files().some((path) => path.endsWith(`${title}.md`))).toBe(true);
  expect(w.show(w.files().find((path) => path.endsWith(`${title}.md`))!)).toContain(
    `Secret words ${RUN}`,
  );
  const dailies = w.files().filter((path) => path.startsWith('Journal/') && path.endsWith('.md'));
  expect(dailies).toHaveLength(1);
  expect(w.show(dailies[0]!).split(`## Plan for the day ${RUN}`)).toHaveLength(2);

  // A note from the CLI reaches the Mac, in the notebook's section.
  const fromCli = JSON.parse(
    w.cli([
      'new',
      `From the CLI ${RUN}`,
      '--text',
      'typed elsewhere',
      '--notebook',
      'nb',
      '--json',
    ]),
  ) as { id: string };
  await syncNow(page, name);
  await chooseMenu(app, 'app.home');
  const cliLink = section(page, name).getByRole('link', { name: `From the CLI ${RUN}` });
  await expect(cliLink).toBeVisible();

  // An agent's clone (the CLI with --agent) makes a folder; Settings → Agent Activity lists it
  // from the branch, with its notebook, and Undo is the Mac's own change, pushed, which the CLI
  // reads (#172, A920; PEN-146: one list across notebooks, no longer on the notebook's page).
  w.cli(['notebook', 'add', `file://${w.remote}`, '--name', 'agent', '--agent', 'Claude Code']);
  const agentFolder = `Agent folder ${RUN}`;
  w.cli(['folder', 'new', agentFolder, '--notebook', 'agent']);
  await syncNow(page, name);
  await go(page, '/settings/agent-activity');
  const activity = page.getByTestId('agent-activity-settings');
  const made = activity
    .getByRole('listitem')
    .filter({ hasText: `Made the folder “${agentFolder}”` });
  await expect(made).toContainText(`✦ Claude Code · ${name}`);
  await made.getByRole('button', { name: 'Undo' }).click();
  await expect(activity.getByTestId('agent-activity-status')).toHaveText(
    `Undone: Made the folder “${agentFolder}”.`,
  );
  await expect(made).toContainText('Undone by Penmoss for Mac');
  await expect
    .poll(async () => {
      await syncNow(page, name);
      return w.cli(['ls', '--notebook', 'nb']);
    })
    .not.toContain(agentFolder);

  // Settings' actions from the menus and the palette (#170 F5): File → Set this git notebook's
  // commit name and email… takes the person to it; its own identity is used from the next
  // commit (#170 F6), and File → Sync this git notebook now pushes it.
  await chooseMenu(app, 'app.home');
  // From the home page, as a person gets there: the menu item is chosen once home has shown,
  // not 3 ms after Close the Note (the failed CI run stayed on home).
  await expect(page).toHaveURL('app://penmoss/');
  const ownCard = page.getByTestId('git-notebook').filter({ hasText: name });
  await chooseMenu(app, 'git.identity');
  // Its page first, at its Git tab, so a failure says whether the command took the person there.
  await expect(page).toHaveURL(`app://penmoss/settings/git-notebooks/${notebookId}?tab=git`);
  await expect(ownCard.getByTestId('git-author-email')).toBeFocused();
  await ownCard.getByTestId('git-author-name').fill('Ryan');
  await ownCard.getByTestId('git-author-email').fill('1234+ryan@users.noreply.github.com');
  await ownCard.getByTestId('git-author').getByRole('button', { name: 'Save' }).click();
  await expect(ownCard.getByTestId('git-author-now')).toContainText(
    'Commits as Ryan <1234+ryan@users.noreply.github.com>, this notebook’s own.',
  );
  await chooseMenu(app, 'app.home');
  await section(page, name).getByTestId('tree-root-drop').click();
  await newNote(page, `Own identity ${RUN}`, 'Committed as the notebook’s own.');
  await expect
    .poll(
      async () => {
        await chooseMenu(app, 'git.syncNow');
        await page.waitForTimeout(500);
        return execFileSync('git', ['-C', w.remote, 'log', '-1', '--format=%an <%ae>', 'main'], {
          encoding: 'utf8',
        }).trim();
      },
      { timeout: 30_000 },
    )
    .toBe('Ryan <1234+ryan@users.noreply.github.com>');
  await page.keyboard.press('ControlOrMeta+KeyK');
  const palette = page.getByRole('dialog', { name: 'Command Palette' });
  await palette.getByRole('combobox', { name: 'Command Palette' }).fill('remove this git');
  await expect(palette.getByRole('option').first()).toContainText(
    'Remove This Git Notebook from This Mac…',
  );
  await page.keyboard.press('Enter');
  // Taken to the button, which still says what would be lost and asks for Touch ID.
  await expect(ownCard.getByTestId('git-remove')).toBeFocused();
  expect(await gitNotebookCount(app)).toBe(1);

  // A git notebook is one notebook (T39 pass 3 review, A912): its folders offer no Turn into
  // notebook, and its section no Open or Close Notebooks (on the sidebar's top row since T53
  // item 5).
  w.cli(['folder', 'new', `Ideas ${RUN}`, '--notebook', 'nb']);
  await syncNow(page, name);
  await chooseMenu(app, 'app.home');
  await section(page, name)
    .getByRole('treeitem', { name: `Ideas ${RUN}`, exact: true })
    .click({ button: 'right' });
  const folderMenu = page.getByRole('menu', { name: `Folder Ideas ${RUN}` });
  await expect(folderMenu.getByRole('menuitem', { name: 'Rename' })).toBeVisible();
  await expect(folderMenu.getByRole('menuitem', { name: 'Turn into Notebook' })).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(section(page, name).locator('[data-command="notebook.manage"]')).toHaveCount(0);

  // Move to Trash, then Undo, from the note: the notebook's own trash both ways (A826), with no
  // account to send it to anyway.
  await cliLink.click();
  await expect(page).toHaveURL(new RegExp(`/notes/${fromCli.id}$`));
  await expect(page.getByTestId('note-view')).toHaveAttribute('data-ready', 'true');
  await chooseMenu(app, 'note.delete');
  const toast = page.getByTestId('trashed-toast');
  await expect(toast).toContainText(`Moved “From the CLI ${RUN}” to Trash`);
  await expect(cliLink).toHaveCount(0);
  await toast.getByTestId('trashed-undo').click();
  await expect(page).toHaveURL(new RegExp(`/notes/${fromCli.id}$`));
  await expect(body(page)).toContainText('typed elsewhere');
  await expect(toast).toBeHidden();
  await expect(cliLink).toBeVisible();

  // A second notebook: Move to Trash from its section while the first one's note is open, then
  // Undo, brings the note back in its own notebook, not in the one whose note is open.
  const otherRemote = join(w.root, 'other.git');
  execFileSync('git', ['init', '--bare', '--quiet', '--initial-branch=main', otherRemote]);
  const otherName = `Other ${RUN}`;
  await go(page, '/settings/git-notebooks');
  await addNotebookPasteUrl(page, `file://${otherRemote}`, otherName);
  await expect(
    settings.getByTestId('git-notebook').getByRole('heading', { name: otherName }),
  ).toBeVisible();
  await chooseMenu(app, 'app.home');
  const other = section(page, otherName);
  await other.getByTestId('tree-root-drop').click();
  const otherNote = await newNote(page, `Elsewhere ${RUN}`, 'in the other notebook');
  await expect(other.locator(`a[href="/notes/${otherNote}"]`)).toBeVisible();
  await cliLink.click();
  await expect(page).toHaveURL(new RegExp(`/notes/${fromCli.id}$`));
  await expect(page.getByTestId('note-view')).toHaveAttribute('data-ready', 'true');
  await other.getByRole('treeitem', { name: `Elsewhere ${RUN}`, exact: true }).click({
    button: 'right',
  });
  await page
    .getByRole('menu', { name: `“Elsewhere ${RUN}”` })
    .getByRole('menuitem', { name: 'Move to Trash' })
    .click();
  await expect(toast).toContainText(`Moved “Elsewhere ${RUN}” to Trash`);
  await expect(other.locator(`a[href="/notes/${otherNote}"]`)).toHaveCount(0);
  await toast.getByTestId('trashed-undo').click();
  await expect(toast).toBeHidden();
  await expect(other.locator(`a[href="/notes/${otherNote}"]`)).toBeVisible();
  await expect(section(page, name).locator(`a[href="/notes/${otherNote}"]`)).toHaveCount(0);
  // Undo opens the note it brought back (A524).
  await expect(page).toHaveURL(new RegExp(`/notes/${otherNote}$`));
  await expect(body(page)).toContainText('in the other notebook');

  // A setting changed here is kept in the Journal notebook (A827).
  await chooseMenu(app, 'theme.toggleDark');
  await expect(page.locator('html')).toHaveAttribute('data-mode', 'dark');

  // An edit just before quitting is pushed by the closing sync (A825), not lost to the delay.
  await go(page, `/notes/${noteId}`);
  await expect(page.getByTestId('note-view')).toHaveAttribute('data-ready', 'true');
  await body(page).click();
  await page.keyboard.press('End');
  await page.keyboard.type(` and before quitting ${RUN}`);
  await expect(body(page)).toContainText(`before quitting ${RUN}`);
  opened.splice(opened.indexOf(launched), 1);
  await app.close();
  await expect
    .poll(() => w.show(w.files().find((path) => path.endsWith(`${title}.md`))!))
    .toContain(`before quitting ${RUN}`);

  // A registry as a Mac before D51 kept it, with a sealed confirmation in the entry: it still
  // loads, and the next write drops the confirmation.
  const registryFile = join(launched.userData, 'git-notebooks.json');
  const registry = JSON.parse(readFileSync(registryFile, 'utf8')) as {
    notebooks: Array<{ notebookId: string; confirmed?: string }>;
  };
  for (const entry of registry.notebooks) {
    if (entry.notebookId === notebookId) entry.confirmed = 'djEwAAAAsealed-by-an-older-mac';
  }
  writeFileSync(registryFile, JSON.stringify(registry, null, 2));

  // Launched again: still the notebook's app, and still dark.
  const again = await launch({
    userData: launched.userData,
    env: { PENMOSS_TEST_GIT_CONFIG: w.config },
  });
  opened.push(again);
  await expect(section(again.page, name)).toBeVisible();
  await expect(again.page.locator('html')).toHaveAttribute('data-mode', 'dark');
  recordOutsideTraffic(again.page, traffic);
  await go(again.page, `/notes/${noteId}`);
  await expect(again.page.getByTestId('note-view')).toHaveAttribute('data-ready', 'true');
  const loaded = await notebookPage(again.page, name);
  await loaded.getByTestId('git-sync-now').click();
  await expect(loaded.getByTestId('git-status')).toHaveAttribute('data-phase', 'synced', {
    timeout: 30_000,
  });
  await expect(loaded.getByTestId('git-privacy')).toHaveCount(0);
  // The File menu has no Confirm private any more.
  expect(
    await again.app.evaluate(
      ({ Menu }) => Menu.getApplicationMenu()?.getMenuItemById('git.confirmPrivate') ?? null,
    ),
  ).toBeNull();
  // A write (Pull Changes, on the Sync tab, here) keeps the notebook and drops the old
  // confirmation.
  await loaded.getByTestId('git-tab-sync').click();
  await loaded.getByTestId('git-pull-interval').selectOption('5');
  await expect.poll(() => readFileSync(registryFile, 'utf8')).toContain('"pullEveryMin": 5');
  expect(readFileSync(registryFile, 'utf8')).not.toContain('"confirmed"');
  expect(checksAsked(again)).toEqual([]);

  // No request or frame outside the app named the notebook, its notes or their words.
  const sent = traffic.join('\n');
  for (const secret of [
    notebookId,
    noteId,
    dailyId,
    fromCli.id,
    otherNote,
    otherName,
    title,
    `Secret words ${RUN}`,
    name,
  ]) {
    expect(sent).not.toContain(secret);
  }
  expect(errors).toEqual([]);
});
