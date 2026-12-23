// Temporary, never merged: the apostrophe walk in the browser, and the seed Android's walk opens.
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { seeded, test } from './fixtures';
import { APOS_SEED, walk } from './_apos_walk';

const OUT = process.env['LIVE_OUT']!;
test.use({ seed: APOS_SEED, viewport: { width: 1280, height: 800 }, deviceScaleFactor: 2 });

test('apos', async ({ page, notebook }) => {
  test.setTimeout(240_000);
  const { remote, noteIds } = seeded(notebook);
  execFileSync('git', ['bundle', 'create', join(OUT, 'seed.bundle'), '--all'], {
    cwd: remote.slice('file://'.length),
  });
  await walk(
    page,
    noteIds,
    (id) => page.goto(`/notes/${id}`),
    (name) => page.screenshot({ path: join(OUT, `${name}.png`) }),
  );
});
