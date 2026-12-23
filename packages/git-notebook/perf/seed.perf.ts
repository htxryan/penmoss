/** Writes the generated notebook to $PENMOSS_SCALE_REPO, a bare repository the measurements read. */
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { it } from 'vitest';
import { budget } from '../../../scripts/budget.mjs';
import { bareRepository } from '../test/support/git';
import { SCALE_NOTES, seedNotebook } from './scale-notebook';

it(`seeds ${SCALE_NOTES} notes`, async () => {
  const repo = process.env['PENMOSS_SCALE_REPO'];
  if (!repo) throw new Error('PENMOSS_SCALE_REPO names the bare repository to write');
  if (existsSync(repo)) return;
  bareRepository(repo);
  const dir = mkdtempSync(join(tmpdir(), 'penmoss-scale-'));
  const start = performance.now();
  await seedNotebook(join(dir, 'clone.git'), repo, SCALE_NOTES);
  budget(`scale ${SCALE_NOTES}: make and push the notebook`, performance.now() - start, null);
  rmSync(dir, { recursive: true, force: true });
});
