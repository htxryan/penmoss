import { expect, type Locator, type Page, seeded, test } from './fixtures';
import { LINE_END, THIS_WEEK } from './keys';
import { storedSetting } from './stored';
import { syncNow } from './support/sync';
import { readRemote } from './support/remote';
import { body, collectErrors, newNote, ULID } from './support/app';

// T19: daily and weekly notes. ⌘D and ⌘⌥W open the note for today and this week (in the
// synced time zone, America/Chicago by default), creating it from its template; the sidebar
// calendar marks the days that have a note; the bar above a periodic note moves to the
// previous and next period and between a day and its week; Settings → Daily Notes changes
// the time zone (a searchable picker) and the templates (saved as you type, PEN-146), which are
// the git notebook's own settings (A827), pushed with it so every device builds the same daily
// notes (T59).

const nav = (page: Page) => page.getByTestId('period-nav');
const calendar = (page: Page) => page.getByTestId('calendar');
const idOf = (page: Page) => ULID.exec(new URL(page.url()).pathname)![1]!;

/** `YYYY-MM-DD` in a zone, the way the app decides which day it is. */
function dayIn(timeZone: string, at = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone }).format(at);
}

async function ready(page: Page) {
  await expect(page.getByTestId('app-root')).toBeVisible();
  await expect(page.locator('button[data-command="note.new"]')).toBeVisible();
}

async function opened(page: Page, title: string) {
  await expect(page).toHaveURL(ULID);
  await expect(page.getByTestId('note-title')).toHaveValue(title);
  await expect(page.getByTestId('note-view')).toHaveAttribute('data-ready', 'true');
}

/**
 * Settings → Daily notes, once the notebook has synced: a value set before that is concurrent
 * with the stored one, and a Yjs map keeps either (by client id), so the change could be lost
 * on the next load.
 */
async function openJournalSettings(page: Page) {
  await page.goto('/');
  await ready(page);
  await expect(page.getByTestId('section-sync')).toHaveAttribute('data-state', 'synced', {
    timeout: 40_000,
  });
  await page.keyboard.press('ControlOrMeta+KeyK');
  const palette = page.getByRole('dialog', { name: 'Command Palette' });
  await palette.getByRole('combobox', { name: 'Command Palette' }).fill('Time Zone and Templates');
  await expect(palette.getByRole('option').first()).toContainText('Time Zone and Templates');
  await page.keyboard.press('Enter');
  const settings = page.getByTestId('journal-settings');
  await expect(settings).toBeVisible();
  return settings;
}

/** Settings → Daily Notes → Time Zone: the picker, searched by the zone's name (PEN-146). */
async function chooseZone(page: Page, settings: Locator, zone: string) {
  await settings.getByRole('button', { name: /^Time Zone/ }).click();
  const picker = page.getByTestId('time-zone-picker');
  await picker.getByRole('combobox', { name: 'Time Zone' }).fill(zone);
  await expect(picker.getByRole('option').first()).toHaveAttribute('data-zone', zone);
  await page.keyboard.press('Enter');
  await expect(picker).toHaveCount(0);
  await expect(settings.getByTestId('time-zone-setting')).toHaveAttribute('data-zone', zone);
}

test('⌘D opens today from the template, and the bar walks days and weeks', async ({ page }) => {
  const errors = collectErrors(page);
  const today = dayIn('America/Chicago');
  await page.goto('/');
  await ready(page);
  await page.keyboard.press('ControlOrMeta+KeyD');
  await opened(page, today);
  const todayId = idOf(page);
  // The default daily template: two headings, and the cursor in the body.
  await expect(body(page).locator('h2')).toHaveText(['Plan', 'Notes']);
  await expect(body(page)).toBeFocused();

  // Filed under Journal/<year>/<month>, and marked in the calendar.
  const tree = page.getByRole('tree', { name: 'Folders and notes' });
  await expect(tree.getByRole('treeitem', { name: /^Journal/ })).toBeVisible();
  const day = calendar(page).locator(`[data-date="${today}"]`);
  await expect(day).toHaveAttribute('aria-current', 'date');
  await expect(day).toHaveAttribute('data-has-note', 'true');
  await expect(day).toHaveAttribute('aria-pressed', 'true');

  // ⌘D again opens the same note, with nothing added.
  await body(page).press(LINE_END);
  await page.keyboard.type('Water the herbs');
  await page.keyboard.press('ControlOrMeta+KeyD');
  await expect(page).toHaveURL(new RegExp(`/notes/${todayId}$`));
  await expect(body(page).locator('h2')).toHaveCount(2);
  await expect(body(page)).toContainText('Water the herbs');

  // Next day, then back.
  await nav(page).locator('[data-command="journal.next"]').click();
  const tomorrow = new Date(`${today}T12:00:00Z`);
  tomorrow.setUTCDate(tomorrow.getUTCDate() + 1);
  await opened(page, tomorrow.toISOString().slice(0, 10));
  await expect(calendar(page).locator(`[data-date="${today}"]`)).toHaveAttribute(
    'aria-pressed',
    'false',
  );
  await nav(page).locator('[data-command="journal.previous"]').click();
  await expect(page).toHaveURL(new RegExp(`/notes/${todayId}$`));
  await expect(body(page)).toContainText('Water the herbs');

  // Day → its week, created from the weekly template, which lists the week's days.
  const weekButton = nav(page).locator('[data-command="journal.week"]');
  const week = /(\d{4}-W\d{2})/.exec((await weekButton.textContent()) ?? '')![1]!;
  await weekButton.click();
  await opened(page, week);
  await expect(body(page).locator('h2')).toHaveText(['Goals', 'Review']);
  const days = nav(page).getByRole('list', { name: 'Days of this week' }).getByRole('button');
  await expect(days).toHaveCount(7);
  // Today and tomorrow have notes; on a Sunday tomorrow is in the next ISO week.
  const sunday = new Date(`${today}T12:00:00Z`).getUTCDay() === 0;
  await expect(nav(page).locator('[data-has-note="true"]')).toHaveCount(sunday ? 1 : 2);
  // Week → one of its days.
  await nav(page).locator('.period-day[data-has-note="true"]').first().click();
  await expect(page).toHaveURL(ULID);
  await expect(nav(page).locator('[data-command="journal.week"]')).toHaveAttribute(
    'data-has-note',
    'true',
  );
  expect(errors).toEqual([]);
});

test('⌘⌥W opens this week; weeks step to their neighbours', async ({ page }) => {
  const errors = collectErrors(page);
  await page.goto('/');
  await ready(page);
  await page.keyboard.press(THIS_WEEK);
  await expect(page).toHaveURL(ULID);
  const title = page.getByTestId('note-title');
  await expect(title).toHaveValue(/^\d{4}-W\d{2}$/);
  const week = await title.inputValue();
  await expect(nav(page)).toHaveAttribute('aria-label', 'Weekly notes');
  const thisWeekId = idOf(page);

  await nav(page).locator('[data-command="journal.next"]').click();
  await expect(title).not.toHaveValue(week);
  await expect(title).toHaveValue(/^\d{4}-W\d{2}$/);
  await expect(body(page).locator('h2')).toHaveText(['Goals', 'Review']);
  await nav(page).locator('[data-command="journal.previous"]').click();
  await expect(page).toHaveURL(new RegExp(`/notes/${thisWeekId}$`));
  await expect(title).toHaveValue(week);

  // The calendar marks the week too.
  await expect(calendar(page).locator('.calendar-week[aria-pressed="true"]')).toHaveAttribute(
    'data-has-note',
    'true',
  );
  expect(errors).toEqual([]);
});

test('the time zone and templates in Settings decide the day and the new note', async ({
  page,
  host,
  notebook,
}) => {
  test.setTimeout(90_000);
  const errors = collectErrors(page);
  // 25 hours apart, so these two zones never share a date.
  const west = 'Pacific/Pago_Pago';
  const east = 'Pacific/Kiritimati';
  {
    const settings = await openJournalSettings(page);
    const zoneRow = settings.getByTestId('time-zone-setting');
    await expect(zoneRow).toHaveAttribute('data-zone', 'America/Chicago');
    await chooseZone(page, settings, east);
    await expect(zoneRow).toHaveAttribute('data-today', dayIn(east));
    // The template saves as you type (no Save button), and the preview fills it in for today.
    const template = settings.getByRole('textbox', { name: 'Daily Template' });
    await template.fill('# Log for {{longDate}}\n\nWeek {{week}}\n');
    await expect(settings.getByTestId('template-preview')).toContainText(dayIn(east));
    await expect(settings.getByTestId('template-preview')).toContainText(/Week \d{4}-W\d{2}/);
    await expect(settings.getByTestId('template-status')).toHaveText('Saved');
    await expect(settings.getByRole('button', { name: 'Save', exact: true })).toHaveCount(0);

    await page.goto('/');
    await ready(page);
    await expect(calendar(page).locator('[aria-current="date"]')).toHaveAttribute(
      'data-date',
      dayIn(east),
    );
    await page.keyboard.press('ControlOrMeta+KeyD');
    await opened(page, dayIn(east));

    // A day no test has opened (the 15th, three months on) is created from the new template.
    const later = new Date(`${dayIn(east)}T12:00:00Z`);
    later.setUTCDate(15);
    later.setUTCMonth(later.getUTCMonth() + 3);
    const date = later.toISOString().slice(0, 10);
    for (let step = 0; step < 3; step++) {
      await calendar(page).getByRole('button', { name: 'Next Month' }).click();
    }
    await calendar(page).locator(`[data-date="${date}"]`).click();
    await opened(page, date);
    await expect(body(page).locator('h1')).toContainText('Log for');
    await expect(body(page)).toContainText(/Week \d{4}-W\d{2}/);
    await expect(calendar(page).locator(`[data-date="${date}"]`)).toHaveAttribute(
      'data-has-note',
      'true',
    );

    // Another zone moves "today" in the calendar straight away.
    const again = await openJournalSettings(page);
    await chooseZone(page, again, west);
    // Settings' back link: in the Mac app, to the note open before Settings (B13).
    await page.locator('.settings-bar .back-link').click();
    await ready(page);
    await expect(calendar(page).locator('[aria-current="date"]')).toHaveAttribute(
      'data-date',
      dayIn(west),
    );
  }
  // The notebook's own settings travel with it: another device reads them from the remote.
  await syncNow(page);
  await expect
    .poll(async () => (await readRemote(host, seeded(notebook).remote)).setting('timeZone'), {
      timeout: 40_000,
    })
    .toBe(west);
  const remote = await readRemote(host, seeded(notebook).remote);
  expect(remote.setting('template.daily')).toBe('# Log for {{longDate}}\n\nWeek {{week}}\n');
  expect(errors).toEqual([]);
});

// T51 item 19 (A947): Settings → Quick Capture (its own page since PEN-146) chooses where Quick
// Capture starts; a choice in the capture form is for that capture only.
test('Quick Capture starts on the default from Settings every time', async ({ page }) => {
  const errors = collectErrors(page);
  await openJournalSettings(page);
  await page
    .getByRole('navigation', { name: 'Settings Sections' })
    .getByRole('link', { name: 'Quick Capture' })
    .click();
  const settings = page.getByTestId('quick-capture-settings');
  await expect(settings).toBeVisible();
  // Quick Capture's settings left Daily Notes.
  await expect(page.getByTestId('journal-settings')).toHaveCount(0);
  const quick = settings.getByTestId('capture-default-setting');
  try {
    await quick.getByText('New Note in Inbox').click();
    await expect(quick.getByRole('radio', { name: 'New Note in Inbox' })).toBeChecked();
    await page.keyboard.press('ControlOrMeta+Shift+KeyK');
    const dialog = page.getByTestId('capture-dialog');
    await expect(dialog.getByRole('radio', { name: 'New Note in Inbox' })).toBeChecked();
    await dialog.getByRole('radio', { name: 'Today’s Note' }).check();
    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
    // Opened again: the default, not the last choice; Settings unchanged.
    await page.keyboard.press('ControlOrMeta+Shift+KeyK');
    await expect(dialog.getByRole('radio', { name: 'New Note in Inbox' })).toBeChecked();
    await page.keyboard.press('Escape');
    await expect(quick.getByRole('radio', { name: 'New Note in Inbox' })).toBeChecked();
    // Stored as this device's setting in the notebook (`device`, A827).
    await expect
      .poll(() => storedSetting(page, 'capture.destination'), { timeout: 10_000 })
      .toBe('inbox');
  } finally {
    await quick.getByText('Today’s Note').click();
    await expect(quick.getByRole('radio', { name: 'Today’s Note' })).toBeChecked();
    await expect
      .poll(() => storedSetting(page, 'capture.destination'), { timeout: 10_000 })
      .toBe('daily');
  }
  expect(errors).toEqual([]);
});

const RUN = `g${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`;

const info = (page: Page) => page.getByRole('complementary', { name: 'Metadata' });

async function openInfo(page: Page) {
  // Metadata's tab icon down the note's edge (T53 item 9): it opens the tab, or closes the panel
  // while that tab shows.
  const tab = page.getByTestId('note-tab-info');
  if ((await tab.getAttribute('aria-selected')) !== 'true') await tab.click();
  await expect(info(page)).toBeVisible();
}
// T42, item 3.
test('Kind is a label on periodic notes only', async ({ page }) => {
  const errors = collectErrors(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/');
  await newNote(page, `Kind ${RUN}`, 'An ordinary note.');
  await openInfo(page);
  const details = info(page).getByTestId('note-details');
  await expect(details).toContainText('Folder');
  await expect(details).not.toContainText('Kind');
  await expect(info(page).getByTestId('info-kind')).toHaveCount(0);

  await page.locator('button[data-command="journal.today"]').first().click();
  await expect(page.getByTestId('note-view')).toHaveAttribute('data-ready', 'true');
  await openInfo(page);
  await expect(info(page).getByTestId('info-kind')).toContainText('Daily note');
  await expect(info(page).getByTestId('note-details')).not.toContainText('Kind');
  expect(errors).toEqual([]);
});

test.describe('west of UTC', () => {
  test.use({ timezoneId: 'America/Chicago' });

  test('today’s note was created today, not the evening before', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/');
    await ready(page);
    await page.locator('button[data-command="journal.today"]').first().click();
    await expect(page.getByTestId('note-view')).toHaveAttribute('data-ready', 'true');
    const day = await page.getByTestId('note-title').inputValue();
    await openInfo(page);
    await expect(info(page).getByTestId('info-created')).toHaveText(
      new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' }).format(
        Date.parse(day),
      ),
    );
  });
});

// T39 pass 2.
test('the calendar is one Tab stop, moved around with the arrow keys', async ({ page }) => {
  const errors = collectErrors(page);
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto('/');
  const calendar = page.getByTestId('calendar');
  await expect(calendar).toBeVisible();
  // Announced as a grid, whose keys move within it.
  await expect(calendar.getByRole('grid')).toBeVisible();
  await expect(calendar.getByRole('gridcell').first()).toBeVisible();
  const today = calendar.locator('[aria-current="date"]');
  const todayDate = (await today.getAttribute('data-date'))!;
  // The section's Move and Hide follow its title (T53 item 8, A988), before the month buttons;
  // from the last of those, Next Month, Tab reaches today's cell, and the next Tab leaves.
  await calendar.locator('.sb-section-toggle').focus();
  await page.keyboard.press('Tab');
  await expect(calendar.getByTestId('section-move')).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(calendar.getByTestId('section-hide')).toBeFocused();
  await calendar.getByRole('button', { name: 'Next Month' }).focus();
  await page.keyboard.press('Tab');
  await expect(today).toBeFocused();
  expect(await calendar.locator('table [tabindex="0"]').count()).toBe(1);
  await page.keyboard.press('Tab');
  expect(await page.evaluate(() => document.activeElement?.closest('.calendar-grid'))).toBeNull();

  // The arrows move by a day; Home goes to Monday, and Left from Monday to its week.
  await page.keyboard.press('Shift+Tab');
  await expect(today).toBeFocused();
  await page.keyboard.press('ArrowRight');
  const next = new Date(`${todayDate}T12:00:00Z`);
  next.setUTCDate(next.getUTCDate() + 1);
  await expect(calendar.locator(`[data-date="${next.toISOString().slice(0, 10)}"]`)).toBeFocused();
  await page.keyboard.press('Home');
  await expect(page.locator(':focus')).toHaveAttribute('data-cell', /^d:/);
  await page.keyboard.press('ArrowLeft');
  await expect(page.locator(':focus')).toHaveClass(/calendar-week/);
  // Page Down shows the next month, focus on the same week.
  const heading = calendar.locator('#calendar-heading');
  const month = await heading.innerText();
  await page.keyboard.press('PageDown');
  await expect(heading).not.toHaveText(month);
  await expect(page.locator(':focus')).toHaveClass(/calendar-week/);
  expect(errors).toEqual([]);
});
