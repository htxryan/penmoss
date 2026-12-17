import { expect, test, type Locator, type Page } from './fixtures';

// PEN-372: Settings → Note → Launch. On Launch opens the Homepage, today's note or a new note in
// front of last session's tabs (a New Note still blank opens again); the Homepage is chosen from
// Quick Open's list or a note's ⋯ menu; Go to Homepage; a Homepage that is gone is Last Session.

const RUN = `${Date.now().toString(36)}${100 + Math.floor(Math.random() * 900)}`;
const ALPHA = `Alpha ${RUN}`;
const BETA = `Beta ${RUN}`;
const GAMMA = `Gamma ${RUN}`;

test.use({
  seed: {
    name: 'Notes',
    notes: [
      { title: ALPHA, markdown: 'The first note.' },
      { title: BETA, markdown: 'The second note.' },
      { title: GAMMA, markdown: 'The third note.' },
    ],
  },
});

const row = (page: Page, title: string) =>
  page.getByTestId('note-list').getByRole('link', { name: title, exact: true });
const strip = (page: Page) => page.getByRole('tablist', { name: 'Open Tabs' });

async function shows(page: Page, title: string): Promise<void> {
  const view: Locator = page.getByTestId('note-view');
  await expect(view).toHaveAttribute('data-ready', 'true');
  await expect(page.getByTestId('note-title')).toHaveValue(title);
}

async function palette(page: Page, title: string): Promise<void> {
  await page.keyboard.press('ControlOrMeta+KeyK');
  const box = page.getByRole('dialog', { name: 'Command Palette' });
  await box.getByRole('combobox').fill(title);
  await expect(box.getByRole('option').first()).toContainText(title);
  await page.keyboard.press('Enter');
  await expect(box).toBeHidden();
}

async function choose(page: Page, label: string): Promise<void> {
  await page.goto('/settings/note');
  const setting = page.getByTestId('on-launch-setting');
  await setting.getByText(label, { exact: true }).click();
  await expect(setting.getByRole('radio', { name: label })).toBeChecked();
}

/** A launch: the app opened at its start page, as the Mac app's window opens. */
async function launch(page: Page): Promise<void> {
  await page.goto('/');
  await expect(row(page, ALPHA)).toBeVisible({ timeout: 40_000 });
}

test('On Launch: Homepage, Today’s Note, New Note, Go to Homepage, Set as Homepage', async ({
  page,
}) => {
  test.setTimeout(150_000);
  const errors: string[] = [];
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(message.text());
  });
  page.on('pageerror', (error) => errors.push(error.message));
  await page.setViewportSize({ width: 1300, height: 860 });
  await launch(page);
  await row(page, ALPHA).click();
  await shows(page, ALPHA);

  // Settings → Note: Last Session, and no Homepage, to start with.
  await page.goto('/settings/note');
  const setting = page.getByTestId('on-launch-setting');
  await expect(setting.getByRole('radio', { name: 'Last Session' })).toBeChecked();
  await expect(page.getByTestId('homepage-title')).toHaveText('None');
  await expect(page.getByTestId('homepage-clear')).toBeDisabled();

  // Choose… is Quick Open's list.
  await page.getByTestId('homepage-choose').click();
  const picker = page.getByTestId('homepage-picker');
  await expect(picker.getByRole('combobox', { name: 'Choose Homepage' })).toBeFocused();
  await page.keyboard.type(BETA);
  await expect(picker.getByRole('option').first()).toContainText(BETA);
  await page.keyboard.press('Enter');
  await expect(picker).toBeHidden();
  await expect(page.getByTestId('homepage-title')).toHaveText(BETA);

  // Homepage: a launch shows it in front of last session's tab.
  await choose(page, 'Homepage');
  await launch(page);
  await shows(page, BETA);
  await expect(strip(page).getByRole('tab', { name: new RegExp(ALPHA) })).toHaveCount(1);
  await expect(strip(page).getByRole('tab', { selected: true })).toContainText(BETA);

  // Go to Homepage from another note goes back to its tab.
  await row(page, GAMMA).click();
  await shows(page, GAMMA);
  await palette(page, 'Go to Homepage');
  await shows(page, BETA);

  // Set as Homepage in a note's ⋯ menu.
  await row(page, GAMMA).click();
  await shows(page, GAMMA);
  await page.getByRole('button', { name: 'Note Actions' }).first().click();
  await page.getByRole('menuitem', { name: 'Set as Homepage' }).click();
  await expect(page.getByTestId('homepage-set')).toContainText('This is your Homepage now');
  await page.goto('/settings/note');
  await expect(page.getByTestId('homepage-title')).toHaveText(GAMMA);

  // A Homepage no open notebook has: Last Session, and Settings says so.
  await page.evaluate(() => localStorage.setItem('penmoss.homepage', '01J00000000000000000000ZZZ'));
  await launch(page);
  await expect(page.getByTestId('note-view')).toHaveAttribute('data-ready', 'true');
  await page.goto('/settings/note');
  await expect(page.getByTestId('homepage-title')).toHaveText('Not Found');
  await expect(page.getByTestId('homepage-setting')).toContainText('Last Session opens instead');
  await page.getByTestId('homepage-clear').click();
  await expect(page.getByTestId('homepage-title')).toHaveText('None');

  // Today's Note.
  await choose(page, 'Today’s Note');
  await launch(page);
  await expect(page.getByTestId('note-title')).toHaveValue(/^\d{4}-\d{2}-\d{2}$/);
  await expect(page.getByTestId('note-view')).toHaveAttribute('data-ready', 'true');
  const todayTitle = await page.getByTestId('note-title').inputValue();
  await expect(strip(page).getByRole('tab', { selected: true })).toContainText(todayTitle);
  // Last session's tab is still there, behind it.
  await expect(strip(page).getByRole('tab', { name: new RegExp(GAMMA) })).toHaveCount(1);

  // New Note: a new note in front; launched again while it is still blank, the same one.
  await choose(page, 'New Note');
  await launch(page);
  await expect(page.getByTestId('note-view')).toHaveAttribute('data-ready', 'true');
  await expect(page.getByTestId('note-title')).toHaveValue('');
  const made = new URL(page.url()).pathname;
  expect(made).toMatch(/^\/notes\//);
  await launch(page);
  await expect(page.getByTestId('note-view')).toHaveAttribute('data-ready', 'true');
  expect(new URL(page.url()).pathname).toBe(made);
  // Named, it is a note like any other: the next launch makes another.
  await page.getByTestId('note-title').fill(`Launched ${RUN}`);
  await expect(row(page, `Launched ${RUN}`)).toBeVisible();
  await launch(page);
  await expect(page.getByTestId('note-title')).toHaveValue('');
  expect(new URL(page.url()).pathname).not.toBe(made);

  expect(errors).toEqual([]);
});
