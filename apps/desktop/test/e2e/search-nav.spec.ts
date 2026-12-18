import { expect, test, type Page } from '@playwright/test';
import { gitNotebook, go, launch, type Launched, newNote, removeDataDirs } from './support';

// Search and navigation in the Mac app (PEN-378, PEN-370, PEN-379): an operator search and Match
// Case, Save Search into Quick Access and back, and the graph's Filter. The web suite covers
// each in full, aliases too (apps/web/test/e2e/search-nav.spec.ts); this proves them in the
// Mac's own window.

const RUN = `s${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`;
const opened: Launched[] = [];
const SHOTS = process.env['PENMOSS_EVIDENCE'];

test.afterEach(async () => {
  for (const { app } of opened.splice(0)) await app.close().catch(() => undefined);
});
test.afterAll(() => removeDataDirs());

const overlay = (page: Page) => page.getByTestId('search');
const input = (page: Page) => overlay(page).getByRole('combobox', { name: 'Search notes' });
const resultIds = (page: Page) =>
  overlay(page)
    .getByRole('listbox', { name: 'Search results' })
    .getByRole('option')
    .evaluateAll((nodes) => nodes.map((node) => node.getAttribute('data-note-id')));

test('the Mac searches with operators and Match Case, saves a search to Quick Access, and filters the graph', async () => {
  test.setTimeout(180_000);
  const launched = await launch({ macWindow: true });
  opened.push(launched);
  const { page } = launched;
  await gitNotebook(launched);
  const budget = await newNote(page, `Budget ${RUN}`, `Spend by 2026-03 on ${RUN} seeds.`);
  const mars = await newNote(page, `Mars ${RUN}`, `Mars is red, says ${RUN}.`);

  // A regular expression and a word: the note whose text matches both.
  await page.keyboard.press('ControlOrMeta+Shift+KeyF');
  await expect(input(page)).toBeFocused();
  await input(page).fill(`/\\d{4}-\\d{2}/ ${RUN}`);
  await expect.poll(() => resultIds(page), { timeout: 30_000 }).toEqual([budget]);
  await input(page).fill(`file:Mars ${RUN}`);
  // The first search that needs the second note: it may still be reaching the index.
  await expect.poll(() => resultIds(page), { timeout: 30_000 }).toEqual([mars]);

  // Match Case: MARS is not Mars.
  await input(page).fill(`MARS ${RUN}`);
  await expect.poll(() => resultIds(page)).toEqual([mars]);
  await overlay(page).getByTestId('search-match-case').click();
  await expect.poll(() => resultIds(page)).toEqual([]);
  await overlay(page).getByTestId('search-match-case').click();

  // Save Search: a Quick Access bookmark that opens the search again.
  await input(page).fill(`file:Mars ${RUN}`);
  await expect.poll(() => resultIds(page)).toEqual([mars]);
  await overlay(page).getByTestId('search-save').click();
  // It asks for a name, the query its placeholder: Return with nothing typed keeps the query.
  await expect(overlay(page).getByTestId('search-name-field')).toBeFocused();
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/mac-search-name.png` });
  await page.keyboard.press('Enter');
  await expect(overlay(page).getByTestId('search-save-notice')).toHaveText(
    'Saved to Quick Access.',
  );
  await expect(input(page)).toBeFocused();
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/mac-search-saved.png` });
  // Escape closes Search from its buttons too, not only from the field.
  await overlay(page).getByTestId('search-save').focus();
  await page.keyboard.press('Escape');
  await expect(overlay(page)).toBeHidden();
  const saved = page.getByTestId('quick-access').locator('[data-kind="search"]');
  await expect(saved).toContainText(`file:Mars ${RUN}`);
  await saved.click();
  await expect(input(page)).toHaveValue(`file:Mars ${RUN}`);
  await expect.poll(() => resultIds(page)).toEqual([mars]);
  await page.keyboard.press('Escape');

  // The graph's Filter: only what its search finds.
  await go(page, '/graph');
  await expect(page.getByTestId('graph-canvas')).toBeVisible();
  await page.getByTestId('graph-filter').fill(`file:Mars ${RUN}`);
  await expect(page.getByTestId('graph-count')).toHaveText('1 note · 0 links');
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/mac-graph-filter.png` });

  // Display and Forces: the sliders, and Restore Defaults.
  await page.getByTestId('graph-tuning').click();
  await page.getByTestId('graph-slider-nodeSize').fill('1.8');
  await expect(page.getByTestId('graph-slider-nodeSize')).toHaveAttribute('aria-valuetext', '180%');
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/mac-graph-display-and-forces.png` });
  await page.getByTestId('graph-tuning-reset').click();
  await expect(page.getByTestId('graph-slider-nodeSize')).toHaveValue('1');
  await page.getByTestId('graph-filter').fill('');
});
