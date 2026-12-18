import { expect, type Page } from '../fixtures';

/**
 * Turns a plugin on or off in the Primary Notebook, through Settings → Plugins, as a person does
 * (Turn On asks first). Leaves the page on Settings → Plugins.
 */
export async function setPlugin(page: Page, id: string, on: boolean): Promise<void> {
  await page.goto('/settings/plugins');
  const toggle = page.getByTestId(`plugin-row-${id}`).getByTestId('plugin-switch');
  if ((await toggle.isChecked()) !== on) {
    await toggle.click();
    if (on) await page.getByRole('dialog').getByRole('button', { name: 'Turn On' }).click();
  }
  if (on) await expect(toggle).toBeChecked();
  else await expect(toggle).not.toBeChecked();
}
