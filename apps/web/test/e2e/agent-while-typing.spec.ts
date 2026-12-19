import { anotherMac, expect, type GitHost, type Page, seeded, test } from './fixtures';
import { LINE_END } from './keys';
import { asAgent, syncNow } from './support/sync';
import { remoteFiles, remoteMarkdown } from './support/remote';
import { body, collectErrors, newNote } from './support/app';

// S3 of the critical-scenario register (scripts/critical.mjs, A1968): an agent edits the very
// note the person is typing in. Three agent edits (an append, a text replacement and a section
// rewrite) and a second Mac's typing arrive while the person types on, each pulled by a Sync Now
// that runs between two keystrokes. Every character and every change survives, the caret stays
// where the person was typing (their chunks come out in one run), there is no conflict copy, the
// history names the agent, and reverting the agent's edit keeps the typing.

const RUN = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`;
const AGENT = `Claude ${RUN}`;
const SYNC_NOW = 'Sync This Git Notebook Now';

const panel = (page: Page) => page.getByTestId('history-panel');

/** Pushes, then waits until the remote's rendered markdown of the note holds every one of `texts`. */
async function pushed(page: Page, host: GitHost, remote: string, id: string, texts: string[]) {
  await syncNow(page);
  for (const text of texts) {
    await expect
      .poll(() => remoteMarkdown(host, remote, id) ?? '', { timeout: 40_000 })
      .toContain(text);
  }
}

/**
 * Sync Now from the palette, then `chunk` typed straight after, while the sync's pull is still
 * coming in; then waits until the notebook says Synced. The palette hands focus back to the note,
 * so the chunk lands wherever the caret was, never where the click or the pull left it.
 */
async function typeThroughSync(page: Page, chunk: string) {
  const dot = page.getByTestId('section-sync').first();
  await expect(page.locator('[data-testid="save-status"][data-state="saving"]')).toHaveCount(0, {
    timeout: 30_000,
  });
  await page.keyboard.press('ControlOrMeta+KeyK');
  const palette = page.getByRole('dialog', { name: 'Command Palette' });
  await palette.getByRole('combobox', { name: 'Command Palette' }).fill(SYNC_NOW);
  await expect(palette.getByRole('option').first()).toContainText(SYNC_NOW);
  await page.keyboard.press('Enter');
  await expect(palette).toBeHidden();
  await page.keyboard.type(chunk, { delay: 15 });
  await expect(dot).toHaveAttribute('data-state', 'synced', { timeout: 30_000 });
}

test('an agent edits the note being typed in: every keystroke and every change survives (S3)', async ({
  page,
  browser,
  host,
  notebook,
}) => {
  test.setTimeout(240_000);
  const errors = collectErrors(page);
  const { remote } = seeded(notebook);
  await page.goto('/');

  // The note: an opening line, and a Plan section the agent will rewrite.
  const id = await newNote(page, `Typing ${RUN}`, 'Opening line');
  await page.keyboard.press('Enter');
  await page.keyboard.type('## Plan');
  await page.keyboard.press('Enter');
  await page.keyboard.type('Plan pending');
  await pushed(page, host, remote, id, ['Opening line', 'Plan pending']);

  // The person starts a draft between the two, and keeps typing in it from here on.
  await body(page).getByText('Opening line').click();
  await page.keyboard.press(LINE_END);
  await page.keyboard.press('Enter');
  await page.keyboard.type('Draft:');

  // Three agent edits, each pushed from the agent's own clone while the person types.
  await asAgent(host, remote, AGENT, (local) => {
    local.edit(
      id,
      { op: 'section', heading: 'Plan', markdown: 'Plan by Claude', mode: 'replace' },
      null,
    );
  });
  await typeThroughSync(page, ' one');
  await expect(body(page)).toContainText('Plan by Claude', { timeout: 15_000 });

  await asAgent(host, remote, AGENT, (local) => {
    local.edit(
      id,
      { op: 'replace', find: 'Opening line', replace: 'First line', all: false },
      null,
    );
  });
  await typeThroughSync(page, ' two');
  await expect(body(page)).toContainText('First line', { timeout: 15_000 });

  await asAgent(host, remote, AGENT, (local) => {
    local.edit(id, { op: 'append', markdown: 'Appended by Claude' }, null);
  });
  await typeThroughSync(page, ' three');
  await page.keyboard.type(' four', { delay: 15 });
  await expect(body(page)).toContainText('Appended by Claude', { timeout: 15_000 });

  // A second Mac types in the line the agent rewrote, and pushes; this Mac types on through it.
  const other = await anotherMac(browser, { remote });
  try {
    const device = other.page;
    await device.goto(`/notes/${id}`);
    const otherBody = body(device);
    await expect(otherBody).toContainText('First line', { timeout: 40_000 });
    await expect(otherBody).toContainText('Plan by Claude');
    await otherBody.getByText('First line').click();
    await device.keyboard.press(LINE_END);
    await device.keyboard.type(', from the other Mac');
    await syncNow(device);
    await typeThroughSync(page, ' five');
    await expect(body(page)).toContainText('First line, from the other Mac', { timeout: 15_000 });
    await page.keyboard.type(' six', { delay: 15 });

    // Every change on this Mac, the typed chunks in one run where the caret was.
    const paragraphs = body(page).locator('p');
    await expect(paragraphs).toHaveText([
      'First line, from the other Mac',
      'Draft: one two three four five six',
      'Plan by Claude',
      'Appended by Claude',
    ]);
    await expect(body(page).getByRole('heading', { name: 'Plan' })).toBeVisible();

    // The same on the remote, and on the other Mac once it pulls; one note, no conflict copy.
    const all = [
      'First line, from the other Mac',
      'Draft: one two three four five six',
      'Plan by Claude',
      'Appended by Claude',
    ];
    await pushed(page, host, remote, id, all);
    expect(remoteMarkdown(host, remote, id)).not.toContain('Opening line');
    expect(remoteMarkdown(host, remote, id)).not.toContain('Plan pending');
    expect(remoteFiles(host, remote).filter((path) => path.includes(RUN))).toHaveLength(1);
    await expect(async () => {
      await syncNow(device);
      await expect(otherBody).toContainText('Draft: one two three four five six', {
        timeout: 2_000,
      });
    }).toPass({ timeout: 40_000 });
  } finally {
    await other.context.close();
  }
  await expect(
    page.getByRole('tree', { name: 'Folders and notes' }).getByRole('treeitem', {
      name: new RegExp(RUN),
    }),
  ).toHaveCount(1);

  // History names the agent; reverting its append keeps everything the people typed.
  await page.getByTestId('note-tab-history').click();
  const versions = panel(page).getByRole('list', { name: 'Versions' });
  await expect(versions.getByRole('button', { name: new RegExp(AGENT) }).first()).toBeVisible({
    timeout: 15_000,
  });
  const append = versions
    .getByRole('button', { name: new RegExp(AGENT) })
    .filter({ hasText: 'Appended by Claude' });
  await expect(append).toHaveCount(1);
  await append.click();
  await panel(page).getByRole('button', { name: 'Revert This Edit' }).click();
  // A revert reads the note's history and writes a change: on a busy runner, past 5 s.
  await expect(panel(page).getByTestId('history-status')).toContainText('later edits are kept', {
    timeout: 30_000,
  });
  await expect(body(page)).not.toContainText('Appended by Claude');
  await expect(body(page).locator('p')).toHaveText([
    'First line, from the other Mac',
    'Draft: one two three four five six',
    'Plan by Claude',
  ]);
  expect(errors).toEqual([]);
});
