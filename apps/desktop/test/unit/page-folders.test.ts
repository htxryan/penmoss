/**
 * A page's folder on the Mac (PEN-334): an agent's `npm install` there never reaches the page,
 * and a folder past the file limit never reads as having lost the page's files; a renamed page
 * takes its own folder along, never another page's.
 */
import { existsSync, mkdtempSync } from 'node:fs';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const data = { dir: '' };
vi.mock('electron', () => ({
  app: { getPath: () => data.dir },
  shell: { openPath: () => Promise.resolve('') },
}));

// Terminal.app is on every Mac but not on CI's Linux runners: the apps there are stood in for.
vi.mock('node:fs', async (real) => {
  const fs = await real<typeof import('node:fs')>();
  const existsSync = (path: Parameters<typeof fs.existsSync>[0]) =>
    String(path).endsWith('.app') || fs.existsSync(path);
  return { ...fs, existsSync, default: { ...fs, existsSync } };
});

const ran: { command: string; args: readonly string[] }[] = [];
vi.mock('../../src/bounded-exec', () => ({
  boundedExec: (run: { command: string; args: readonly string[] }) => {
    ran.push(run);
    return Promise.resolve({ kind: 'exit', code: 0 });
  },
}));

const { closePageFolder, launchClaudeCode, openPageFolder, rereadPageFolder } =
  await import('../../src/page-folders');

type Change = readonly [string, Uint8Array | null];
const text = (s: string) => new TextEncoder().encode(s);

function owner() {
  const sent: { key: string; changes: readonly Change[] }[] = [];
  const handlers: (() => void)[] = [];
  return {
    sent,
    destroy: () => handlers.forEach((f) => f()),
    contents: {
      isDestroyed: () => false,
      send: (_event: string, payload: { key: string; changes: readonly Change[] }) =>
        sent.push(payload),
      once: (_event: string, f: () => void) => handlers.push(f),
    } as never,
  };
}

const KEY = 'nb1/01JPAGE0000000000000ABCDEF';
const PAGE: Change[] = [
  ['index.html', text('<h1>Hi</h1>')],
  ['style.css', text('h1{}')],
  ['script.js', text('1')],
];

beforeEach(() => {
  data.dir = mkdtempSync(join(tmpdir(), 'page-folders-'));
});
afterEach(async () => {
  // A watcher's read that began before closePageFolder may still be writing its record.
  await rm(data.dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
});

describe('a page’s folder', () => {
  it('keeps node_modules, and a folder past the limit, from deleting the page’s files', async () => {
    const o = owner();
    const opened = (await openPageFolder(o.contents, KEY, 'Garden', PAGE))!;
    expect(opened.changes).toEqual([]);
    // An agent installs packages: 600 files that sort before the page's own.
    for (let i = 0; i < 600; i++) {
      const dir = join(opened.path, 'aaa', `m${String(i).padStart(3, '0')}`);
      await mkdir(dir, { recursive: true });
      await writeFile(join(dir, 'x.js'), String(i));
    }
    await mkdir(join(opened.path, 'node_modules', 'left-pad'), { recursive: true });
    await writeFile(join(opened.path, 'node_modules', 'left-pad', 'index.js'), 'pad');
    await writeFile(join(opened.path, 'index.html'), '<h1>Hello</h1>');
    await rereadPageFolder(KEY);
    const changes = o.sent.flatMap((s) => s.changes);
    expect(changes.find(([p]) => p === 'index.html')?.[1]).toEqual(text('<h1>Hello</h1>'));
    expect(changes.filter(([, bytes]) => bytes === null)).toEqual([]);
    expect(changes.some(([p]) => p.startsWith('node_modules/'))).toBe(false);
    closePageFolder(o.contents, KEY);
  });

  it('opening again after a rename moves only its own folder, and loses nothing', async () => {
    const o = owner();
    const first = (await openPageFolder(o.contents, KEY, 'Garden', PAGE))!;
    await writeFile(join(first.path, 'notes.txt'), 'mine');
    closePageFolder(o.contents, KEY);
    // Another page whose id ends the same way has a folder of its own.
    const other = join(data.dir, 'Pages', 'Seeds (ABCDEF)');
    await mkdir(other, { recursive: true });
    await writeFile(join(other, 'index.html'), 'theirs');

    const renamed = (await openPageFolder(o.contents, KEY, 'Allotment', PAGE))!;
    expect(renamed.path.endsWith('Allotment (ABCDEF)')).toBe(true);
    expect(existsSync(first.path)).toBe(false);
    expect(await readFile(join(renamed.path, 'notes.txt'), 'utf8')).toBe('mine');
    expect(await readFile(join(other, 'index.html'), 'utf8')).toBe('theirs');
    closePageFolder(o.contents, KEY);
  });

  it('Launch Claude Code opens Terminal in the page’s folder running claude with its guide', async () => {
    const o = owner();
    const opened = (await openPageFolder(o.contents, KEY, 'Garden', PAGE))!;
    ran.length = 0;
    expect(await launchClaudeCode(o.contents, KEY, 'terminal', 'Pages’ guide')).toBe(true);
    expect(ran).toHaveLength(1);
    const [app, script] = [ran[0]!.args[1]!, ran[0]!.args[2]!];
    expect([ran[0]!.command, ran[0]!.args[0], app]).toEqual(['/usr/bin/open', '-a', 'Terminal']);
    const command = await readFile(script, 'utf8');
    expect(command).toContain(`cd '${opened.path}' && exec claude --append-system-prompt`);
    expect(await readFile(script.replace(/\.command$/, '.md'), 'utf8')).toBe('Pages’ guide');
    // Another window's page launches nothing.
    expect(await launchClaudeCode(owner().contents, KEY, 'terminal', '')).toBe(false);
    closePageFolder(o.contents, KEY);
  });
});
