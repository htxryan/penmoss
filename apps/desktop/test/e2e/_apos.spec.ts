// Temporary, never merged: the apostrophe walk in the Mac app, on GitHub's Mac.
import { test } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { GitHost } from '../../../web/test/e2e/support/git-host';
import { APOS_SEED, walk } from '../../../web/test/e2e/_apos_walk';
import { firstRunPasteUrl, go, launch, mainBounds } from './support';

const OUT = process.env['LIVE_OUT']!;

test('apos', async () => {
  test.setTimeout(600_000);
  const host = new GitHost();
  const { remote, noteIds } = await host.seed(APOS_SEED);
  const { app, page } = await launch({ macWindow: false });
  page.setDefaultTimeout(20_000);
  const shot = async (name: string) => {
    await page.waitForTimeout(450);
    const id = await app.evaluate(({ BrowserWindow }) =>
      BrowserWindow.getAllWindows()
        .find((w) => w.isVisible() && !/capture/.test(w.webContents.getURL()))
        ?.getMediaSourceId(),
    );
    if (!id) return console.log('[apos] no window for', name);
    execFileSync('screencapture', ['-x', '-o', `-l${id.split(':')[1]}`, join(OUT, `${name}.png`)]);
  };
  await mainBounds(app, { x: 40, y: 60, width: 1280, height: 800 });
  await page.getByTestId('first-run').getByTestId('first-run-start').click();
  await page.reload();
  await firstRunPasteUrl(page, remote);
  await page.locator('#app-sidebar').waitFor({ timeout: 60_000 });
  await walk(page, noteIds, (id) => go(page, `/notes/${id}`), shot);
  await app.close();
});
