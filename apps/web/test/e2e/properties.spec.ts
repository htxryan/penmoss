/**
 * A note's properties in the Metadata tab (PEN-208, A1756): Add Property… with a type, each
 * type's control, the name's menu (Rename…, Type, Remove Property), a lossy type change asked
 * about first, another window of the note following along, and the file in git holding them
 * after Penmoss's own keys.
 */
import { expect, type Page, seeded, test } from './fixtures';
import { collectErrors, newNote } from './support/app';
import { remoteMarkdown } from './support/remote';
import { syncNow } from './support/sync';

const RUN = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`;
const info = (page: Page) => page.getByRole('complementary', { name: 'Metadata' });
const property = (page: Page, name: string) =>
  info(page).locator(`[data-testid="property"][data-property="${name}"]`);

async function addProperty(page: Page, name: string, type: string) {
  const panel = info(page);
  await panel.getByTestId('property-add').click();
  await panel.getByTestId('property-form-name').fill(name);
  await panel.getByTestId('property-form-type').selectOption({ label: type });
  await panel.getByTestId('property-form-submit').click();
  await expect(property(page, name)).toBeVisible();
}

test('properties: added by type, edited, renamed, retyped, removed, and written to the file', async ({
  page,
  context,
  host,
  notebook,
}) => {
  test.setTimeout(120_000);
  const errors = collectErrors(page);
  const { remote } = seeded(notebook);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/');
  const id = await newNote(page, `Reading ${RUN}`, 'A novel about trees.');
  const panel = info(page);

  // None yet: only Add Property….
  await expect(panel.getByRole('heading', { name: 'Properties' })).toBeVisible();
  await expect(panel.getByTestId('properties')).toHaveCount(0);
  await expect(panel.getByTestId('property-add')).toHaveText('Add Property…');

  // A name Penmoss keeps for itself is refused, saying why.
  await panel.getByTestId('property-add').click();
  await panel.getByTestId('property-form-name').fill('title');
  await panel.getByTestId('property-form-submit').click();
  await expect(panel.getByRole('alert')).toContainText('one of Penmoss’s own fields');
  await panel.getByRole('button', { name: 'Cancel' }).click();

  // One of each type, each with its control.
  await addProperty(page, 'author', 'Text');
  await property(page, 'author').getByTestId('property-value').fill('Richard Powers');
  await property(page, 'author').getByTestId('property-value').press('Enter');
  await addProperty(page, 'rating', 'Number');
  await property(page, 'rating').getByTestId('property-value').fill('4.5');
  await property(page, 'rating').getByTestId('property-value').press('Enter');
  await addProperty(page, 'finished', 'Checkbox');
  await property(page, 'finished').getByTestId('property-value').check();
  await addProperty(page, 'started', 'Date');
  await property(page, 'started').getByTestId('property-value').fill('2026-11-30');
  await property(page, 'started').getByTestId('property-value').press('Enter');
  await addProperty(page, 'shelves', 'List');
  const add = property(page, 'shelves').getByTestId('property-list-add');
  await add.fill('fiction');
  await add.press('Enter');
  await add.fill('trees');
  await add.press('Enter');
  await expect(property(page, 'shelves').locator('.tag-chip-name')).toHaveText([
    'fiction',
    'trees',
  ]);
  await expect(panel.getByTestId('property')).toHaveCount(5);

  // Another window of the note follows along.
  const other = await context.newPage();
  await other.setViewportSize({ width: 1440, height: 900 });
  await other.goto(`/notes/${id}`);
  await expect(property(other, 'author').getByTestId('property-value')).toHaveValue(
    'Richard Powers',
  );
  await property(page, 'rating').getByTestId('property-value').fill('5');
  await property(page, 'rating').getByTestId('property-value').press('Enter');
  await expect(property(other, 'rating').getByTestId('property-value')).toHaveValue('5');
  await other.close();

  // Rename… keeps the value and the place.
  await property(page, 'author').getByTestId('property-name').click();
  await page.getByRole('menuitem', { name: 'Rename…' }).click();
  await panel.getByTestId('property-form-name').fill('writer');
  await panel.getByTestId('property-form-submit').click();
  await expect(panel.getByTestId('property').first()).toHaveAttribute('data-property', 'writer');
  await expect(property(page, 'writer').getByTestId('property-value')).toHaveValue(
    'Richard Powers',
  );

  // A type change that would lose the value asks first, naming it; Cancel keeps it.
  await property(page, 'writer').getByTestId('property-name').click();
  await page.getByTestId('property-type-number').click();
  const ask = panel.getByTestId('property-retype');
  await expect(ask).toContainText('Change “writer” to Number?');
  await expect(ask).toContainText('“Richard Powers”');
  await ask.getByRole('button', { name: 'Cancel' }).click();
  await expect(ask).toHaveCount(0);
  await expect(property(page, 'writer').getByTestId('property-value')).toHaveValue(
    'Richard Powers',
  );
  // One that keeps it just changes: a date becomes a date and time.
  await property(page, 'started').getByTestId('property-name').click();
  await page.getByTestId('property-type-datetime').click();
  await expect(property(page, 'started').getByTestId('property-value')).toHaveValue(
    '2026-11-30T00:00',
  );

  // Remove Property.
  await property(page, 'finished').getByTestId('property-name').click();
  await page.getByTestId('property-remove').click();
  // It has a value: asked first, naming it.
  const ask2 = panel.getByTestId('property-remove-ask');
  await expect(ask2).toContainText('Remove “finished”?');
  await expect(ask2).toContainText('Its value, “true”, goes with it.');
  await ask2.getByTestId('property-remove-confirm').click();
  await expect(property(page, 'finished')).toHaveCount(0);

  // The file holds them after Penmoss's keys, in order, each as YAML of its type.
  const front = () => (remoteMarkdown(host, remote, id) ?? '').split('\n---\n')[0] ?? '';
  await syncNow(page);
  await expect
    .poll(front, { timeout: 40_000 })
    .toMatch(
      /\nupdated: [^\n]+\nwriter: Richard Powers\nrating: 5\nstarted: 2026-11-30T00:00\nshelves: \[fiction, trees\]$/,
    );

  // Another note's Add Property… suggests the names this one uses, with their type.
  await newNote(page, `Next ${RUN}`, 'Another book.');
  await panel.getByTestId('property-add').click();
  await expect(panel.locator('datalist option[value="shelves"]')).toHaveCount(1);
  await panel.getByTestId('property-form-name').fill('rating');
  await expect(panel.getByTestId('property-form-type')).toHaveValue('number');
  await panel.getByTestId('property-form-submit').click();
  await expect(property(page, 'rating').getByTestId('property-value')).toHaveAttribute(
    'type',
    'number',
  );
  expect(errors).toEqual([]);
});
