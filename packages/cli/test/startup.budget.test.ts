/**
 * The CLI's startup (`penmoss`, the bundle build.js ships): a process that loads it and answers
 * `--version`, and one that prints `help`, each under 300 ms at the median of seven, node's own
 * start included (CI's runner: 98 ms). Agents start it once per command, so this is what each of
 * their calls costs before any work. A wall-clock budget (A1244): `task budgets` runs it, never
 * `task check`; process.test.ts and help.test.ts cover what it prints.
 */
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';
import { budget, median } from '../../../scripts/budget.mjs';

const dirs: string[] = [];
afterAll(async () => {
  for (const dir of dirs) await rm(dir, { recursive: true, force: true });
});

describe('the CLI’s startup', () => {
  it('answers --version and help quickly', async () => {
    const bundleDir = await mkdtemp(join(tmpdir(), 'penmoss-startup-'));
    const home = await mkdtemp(join(tmpdir(), 'penmoss-startup-home-'));
    dirs.push(bundleDir, home);
    execFileSync(process.execPath, [
      fileURLToPath(new URL('../build.js', import.meta.url)),
      bundleDir,
    ]);
    const bundle = join(bundleDir, 'penmoss.js');
    const env = {
      PATH: process.env['PATH'] ?? '',
      HOME: home,
      PENMOSS_HOME: join(home, '.penmoss'),
    };

    const timed = (args: string[]) => {
      const samples: number[] = [];
      let out = '';
      for (let run = 0; run < 7; run += 1) {
        const started = performance.now();
        const done = spawnSync(process.execPath, [bundle, ...args], { env, encoding: 'utf8' });
        samples.push(performance.now() - started);
        expect(done.status, done.stderr).toBe(0);
        out = done.stdout;
      }
      return { ms: median(samples), out };
    };

    const version = timed(['--version']);
    expect(version.out.trim()).toMatch(/\d/);
    const help = timed(['help']);
    expect(help.out).toContain('penmoss');

    budget('cli: startup, --version, median', version.ms, 300);
    budget('cli: startup, help, median', help.ms, 300);
  }, 300_000);
});
