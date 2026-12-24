import { execFileSync, spawn, type ChildProcess } from 'node:child_process';
import { appendFileSync, mkdirSync, symlinkSync } from 'node:fs';
import { homedir } from 'node:os';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { EMBEDDING_GEMMA, fetchModel } from '@penmoss/embed';
import { expect, test } from '@playwright/test';
import type { DesktopMeaningStatus } from '@penmoss/host-api';
import { dataDir, DESKTOP, firstRunPasteUrl, launch, notebookSection, removeDataDirs, runInMainPage } from './support';

// Temporary: the memory of the Mac app and four agents' connections, everything indexed, at rest.
const REPO = process.env['PENMOSS_SCALE_REPO']!;
const NOTES = Number(process.env['PENMOSS_SCALE_NOTES']);
const MODELS = join(homedir(), 'Library', 'Caches', 'penmoss-ci', 'models');
const say = (text: string) => {
  console.log(text);
  appendFileSync(process.env['MEM_OUT']!, `${text}\n`);
};
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
test.afterAll(() => removeDataDirs());

/** The physical footprint (what Activity Monitor shows) of `root` and everything under it, MB. */
function footprint(root: number, name: string): number {
  const rows = execFileSync('ps', ['-axww', '-o', 'pid=,ppid=,command='], { encoding: 'utf8' })
    .split('\n')
    .map((line) => /^\s*(\d+)\s+(\d+)\s+(.*)$/.exec(line))
    .filter((row) => row !== null)
    .map(([, pid, ppid, command]) => ({ pid: Number(pid), ppid: Number(ppid), command: command! }));
  const family = new Set([root]);
  for (const row of rows) for (const each of rows) if (family.has(each.ppid)) family.add(each.pid);
  let total = 0;
  for (const { pid, command } of rows.filter((each) => family.has(each.pid))) {
    let text = '';
    try {
      text = execFileSync('footprint', [String(pid)], { encoding: 'utf8', timeout: 60_000 });
    } catch {
      continue;
    }
    const [, size, unit] = /phys_footprint: ([\d.]+) (KB|MB|GB)/.exec(text)!;
    const [, peak, peakUnit] = /phys_footprint_peak: ([\d.]+) (KB|MB|GB)/.exec(text)!;
    const mb = (value: string, of: string) => Number(value) * { KB: 0.001, MB: 1, GB: 1000 }[of]!;
    total += mb(size!, unit!);
    const type = /--type=(\S+)/.exec(command)?.[1] ?? 'main';
    const sub = /--utility-sub-type=(\S+)/.exec(command)?.[1] ?? '';
    say(`  ${name}: ${type} ${sub} ${mb(size!, unit!).toFixed(0)} MB (peak ${mb(peak!, peakUnit!).toFixed(0)})`);
  }
  say(`TOTAL ${name}: ${total.toFixed(0)} MB`);
  return total;
}

test('memory', async () => {
  test.setTimeout(80 * 60_000);
  mkdirSync(MODELS, { recursive: true });
  const home = dataDir();
  symlinkSync(MODELS, join(home, 'models'));
  await fetchModel(EMBEDDING_GEMMA, { home });
  const launched = await launch({ env: { PENMOSS_HOME: home, PENMOSS_TEST_MEANING: 'no-download' } });
  const { app, page } = launched;
  await firstRunPasteUrl(page, `file://${REPO}`);
  await expect(notebookSection(page, 'Scale')).toBeVisible({ timeout: 120_000 });
  const status = () =>
    runInMainPage(app, 'window.penmossDesktop.meaning.status()') as Promise<DesktopMeaningStatus>;
  await expect
    .poll(
      async () => {
        const now = await status();
        return now.state === 'ready' ? now.indexed : -1;
      },
      { timeout: 60 * 60_000, intervals: [5_000] },
    )
    .toBeGreaterThanOrEqual(NOTES);
  footprint(app.process().pid!, 'app, just indexed');
  await wait(100_000);
  const totals = [footprint(app.process().pid!, 'app, at rest')];
  const electron = createRequire(import.meta.url)('electron') as unknown as string;
  const servers: ChildProcess[] = [];
  const env = { ...process.env, PENMOSS_HOME: home, PENMOSS_ANALYTICS: 'off' };
  for (let n = 1; n <= 4; n++) {
    const server = spawn(electron, [DESKTOP, '--penmoss-cli', 'mcp'], { env });
    servers.push(server);
    let out = '';
    server.stdout.on('data', (chunk: Buffer) => (out += chunk.toString()));
    server.stderr.on('data', (chunk: Buffer) => process.stderr.write(chunk));
    const ask = async (id: number, method: string, params: object) => {
      const from = performance.now();
      server.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`);
      await expect.poll(() => out.includes(`"id":${id},`) || out.includes(`"id":${id}}`), { timeout: 120_000, intervals: [50] }).toBe(true);
      return performance.now() - from;
    };
    await ask(101, 'initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'claude-code', version: '1' } });
    const list = await ask(102, 'tools/call', { name: 'list_recent', arguments: {} });
    const search = await ask(103, 'tools/call', { name: 'search_notes', arguments: { query: 'river mill' } });
    const again = await ask(104, 'tools/call', { name: 'search_notes', arguments: { query: 'an old garden' } });
    say(`agent ${n}: first list ${list.toFixed(0)} ms, search ${search.toFixed(0)} ms, again ${again.toFixed(0)} ms`);
    say(out.split('\n').filter((line) => line.includes('"id":104'))[0]!.slice(0, 300));
  }
  footprint(servers[3]!.pid!, 'agent 4, just searched');
  await wait(100_000);
  for (const [n, server] of servers.entries()) totals.push(footprint(server.pid!, `agent ${n + 1}, at rest`));
  say(`EVERYTHING at rest: ${totals.reduce((a, b) => a + b, 0).toFixed(0)} MB`);
  for (const server of servers) server.kill();
  await app.close();
});
