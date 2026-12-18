import { expect, test, type Page } from './fixtures';
import { collectErrors } from './support/app';
import { setPlugin } from './support/plugins';

// Dad Jokes, a built-in plugin (PEN-389, PEN-394): on, the empty window's heading is a dad joke
// (A1576); off, it reads Welcome to Penmoss, the two hints under it either way. The plugin's
// switch replaced the Appearance setting, so Settings has no Dad Jokes row any more.

const heading = (page: Page) => page.getByTestId('empty-state').getByRole('heading', { level: 2 });
const hints = (page: Page) => page.getByTestId('empty-state').getByTestId('empty-hint');

test('Dad Jokes: a joke in the empty window while its plugin is on, Welcome to Penmoss while off', async ({
  page,
}) => {
  const errors = collectErrors(page);
  await setPlugin(page, 'app.penmoss.dad-jokes', true);
  await page.goto('/');
  await expect(heading(page)).toHaveText(/\S/, { timeout: 40_000 });
  await expect(heading(page)).not.toHaveText('Welcome to Penmoss');
  await expect(hints(page)).toHaveCount(2);

  // Off: the heading welcomes; the hints stay.
  await setPlugin(page, 'app.penmoss.dad-jokes', false);
  await page.goto('/');
  await expect(heading(page)).toHaveText('Welcome to Penmoss', { timeout: 40_000 });
  await expect(hints(page)).toHaveText([
    /^Open a note or create one with New Note/,
    /^Or open the Command Palette/,
  ]);

  // Appearance has no Dad Jokes switch, and Search Settings finds no joke setting.
  await page.goto('/settings/appearance');
  await expect(page.getByTestId('font-settings')).toBeVisible();
  await expect(page.getByRole('switch', { name: 'Dad Jokes' })).toHaveCount(0);
  await page.getByRole('searchbox', { name: 'Search Settings' }).fill('joke');
  await expect(page.getByTestId('settings-search-result')).toHaveCount(0);

  // On again: a joke.
  await setPlugin(page, 'app.penmoss.dad-jokes', true);
  await page.goto('/');
  await expect(heading(page)).toHaveText(/\S/, { timeout: 40_000 });
  await expect(heading(page)).not.toHaveText('Welcome to Penmoss');
  expect(errors).toEqual([]);
});
