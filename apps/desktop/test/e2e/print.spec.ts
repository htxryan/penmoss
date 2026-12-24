import { expect, test } from '@playwright/test';
import { gitNotebook, launch, type Launched, newNote, removeDataDirs } from './support';

// A2054: File → Print… gets the page ready, then opens macOS's print panel, which this stands in
// for: a real one would hold the test.

let launched: Launched | null = null;
test.afterEach(async () => {
  await launched?.app.close().catch(() => undefined);
  launched = null;
});
test.afterAll(() => removeDataDirs());

test('File → Print… opens the panel once the page shows its light colours', async () => {
  launched = await launch();
  const { app, page } = launched;
  await gitNotebook(launched);
  await newNote(page, `Print ${Date.now().toString(36)}`, 'On paper');
  await page.emulateMedia({ colorScheme: 'dark' });
  await app.evaluate(({ BrowserWindow }) => {
    const panel = { asked: 0, close: () => undefined as void };
    (globalThis as unknown as { panel: typeof panel }).panel = panel;
    for (const { webContents } of BrowserWindow.getAllWindows()) {
      Reflect.set(
        webContents,
        'print',
        (_options: object, done: (ok: boolean, why: string) => void) => {
          panel.asked += 1;
          panel.close = () => done(false, 'Print job canceled');
        },
      );
    }
  });
  const html = page.locator('html');
  await expect(html).toHaveAttribute('data-mode', 'dark');
  await app.evaluate(({ Menu }) => {
    (
      Menu.getApplicationMenu()?.getMenuItemById('file.print') as unknown as { click(): void }
    ).click();
  });
  const panel = () =>
    app.evaluate(() => (globalThis as unknown as { panel: { asked: number } }).panel.asked);
  await expect.poll(panel).toBe(1);
  await expect(html).toHaveAttribute('data-mode', 'light');
  await app.evaluate(() => (globalThis as unknown as { panel: { close(): void } }).panel.close());
  await expect(html).toHaveAttribute('data-mode', 'dark');
});
