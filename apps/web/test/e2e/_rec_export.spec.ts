// Temporary: export the recording seed as a bare repository for the Mac and Android (not committed).
import { cpSync, rmSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { expect, seeded, test } from './fixtures';
import { SEED } from './_rec_seed';

test.use({ seed: SEED });

test('export the recording seed', async ({ page, notebook }) => {
  const nb = seeded(notebook);
  await page.goto('/');
  await expect(page.getByText('Shelf Notes').first()).toBeVisible({ timeout: 30_000 });
  const from = nb.remote.startsWith('file://') ? fileURLToPath(nb.remote) : nb.remote;
  const to = `${process.env['REC_OUT']}/seed.git`;
  rmSync(to, { recursive: true, force: true });
  cpSync(from, to, { recursive: true });
  console.log('SEED', from, '->', to);
});
