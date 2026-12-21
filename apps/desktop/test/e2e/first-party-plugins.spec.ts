import { expect, test } from '@playwright/test';
import {
  body,
  gitNotebook,
  holdForProof,
  launch,
  type Launched,
  mainBounds,
  newNote,
  removeDataDirs,
  turnOnPlugins,
} from './support';

// Mac smoke for shipped built-in plugins (PEN-367, PEN-389): proves built-in plugins are off by
// default in a new notebook (A1953) and, once enabled, load from the app's `plugins/` directory
// and run in main's runner (`penmoss-frame://runner`). Full per-plugin choreography lives in
// apps/web/test/e2e/first-party-plugins.spec.ts and built-in-plugins.spec.ts.

const opened: Launched[] = [];

test.afterEach(async () => {
  for (const { app } of opened.splice(0)) await app.close().catch(() => undefined);
});
test.afterAll(() => removeDataDirs());

test('shipped plugins are off by default, then answer the editor from main’s penmoss-frame://runner', async () => {
  test.setTimeout(180_000);
  const launched = await launch();
  opened.push(launched);
  const { app, page, errors } = launched;
  await mainBounds(app, { x: 0, y: 0, width: 1440, height: 900 });
  await gitNotebook(launched, 'Personal');

  // Off in a new notebook (A1953): Mermaid code stays plain text until enabled.
  await newNote(page, 'Seed Diagram', '');
  await page.keyboard.type('```mermaid');
  await page.keyboard.press('Enter');
  await page.keyboard.type('graph TD\n  A[Seed] --> B[Sprout]');
  const diagram = body(page).locator('.pm-code-block[data-language="mermaid"]');
  await expect(diagram.locator('pre')).toContainText('A[Seed] --> B[Sprout]');
  await expect(diagram.locator('.pm-diagram')).toHaveCount(0);

  await turnOnPlugins(page, ['app.penmoss.dates', 'app.penmoss.mermaid']);

  // Mermaid draws in its service frame on main's penmoss-frame://runner.
  await page.getByRole('treeitem', { name: 'Seed Diagram', exact: true }).click();
  await expect(diagram.locator('img.pm-diagram-picture')).toBeVisible({ timeout: 30_000 });
  await expect(
    page.locator('[data-testid="plugin-service-frame"][data-plugin="app.penmoss.mermaid"]'),
  ).toHaveAttribute('src', /^penmoss-frame:\/\/runner\/frame\?g=/);

  // Natural Language Dates suggests from main's runner too.
  await newNote(page, 'Errands', 'Call the dentist @tom');
  const menu = page.getByTestId('plugin-suggest-menu');
  await expect(menu.getByRole('option').first()).toContainText('Tomorrow', { timeout: 30_000 });
  await expect(page.getByTestId('plugin-service-frame').first()).toHaveAttribute(
    'src',
    /^penmoss-frame:\/\/runner\/frame\?g=/,
  );
  await page.keyboard.press('Enter');
  await expect(body(page).locator('a.pm-wikilink')).toHaveCount(1);
  await holdForProof(page);
  expect(errors).toEqual([]);
});
