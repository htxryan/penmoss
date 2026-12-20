/**
 * A page's folder on this Mac (PEN-334, PEN-333): Open In… writes a page's files into a folder of
 * its own, under the app's data, and keeps the two in step while the app runs. The page is the
 * truth: the window that opened it writes each change of the page's files here ([write]), and an
 * edit saved in the folder (VS Code, TextEdit, an agent in a terminal) goes back to that window
 * as `pageFolderChanged`. Files whose names start with a dot (.DS_Store, .vscode) stay in the
 * folder only. Launch Claude Code opens a terminal there.
 */
import { app, shell, type WebContents } from 'electron';
import { createHash } from 'node:crypto';
import { existsSync, watch, type FSWatcher } from 'node:fs';
import { chmod, mkdir, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, join, relative, sep } from 'node:path';
import { boundedExec } from './bounded-exec';
import { EVENT } from './ipc-contract';
import { asideName, reconcile } from './page-folder-sync';

import type { PageFolderApp, PageFolderApps, PageFolderChange } from '../../web/src/desktop/bridge';

export type { PageFolderChange };

/** The terminals Launch Claude Code knows how to start in a folder with a command. */
export const TERMINALS = [
  { id: 'terminal', name: 'Terminal', bundle: 'Utilities/Terminal.app' },
  { id: 'iterm', name: 'iTerm', bundle: 'iTerm.app' },
  { id: 'ghostty', name: 'Ghostty', bundle: 'Ghostty.app' },
  { id: 'wezterm', name: 'WezTerm', bundle: 'WezTerm.app' },
  { id: 'kitty', name: 'kitty', bundle: 'kitty.app' },
  { id: 'alacritty', name: 'Alacritty', bundle: 'Alacritty.app' },
] as const;

export type TerminalId = (typeof TERMINALS)[number]['id'];

/** The biggest folder kept in step, in files: a page is a handful. */
const MAX_FILES = 500;
/** An edit saved in the folder is read this long after the last change to it. */
const SETTLE_MS = 150;

interface Mirror {
  readonly key: string;
  readonly dir: string;
  readonly owner: WebContents;
  /** Each file's hash as last written or read, so a write of ours is not sent back. */
  readonly known: Map<string, string>;
  watcher: FSWatcher | null;
  timer: ReturnType<typeof setTimeout> | null;
}

const mirrors = new Map<string, Mirror>();

const hash = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');

/** The file in a page's folder that names its page, so a renamed page finds its folder. */
const PAGE_KEY_FILE = '.penmoss-page';

/** A page's key (`<notebook>/<id>`) as it may sit in a folder's name. */
const KEY = /^[A-Za-z0-9_-]{1,64}\/[A-Za-z0-9_-]{1,64}$/;

/** A path in a page: relative, no dot segments, no backslashes. */
function safePagePath(path: string): boolean {
  return (
    path.length > 0 &&
    path.length <= 255 &&
    !path.startsWith('/') &&
    !path.includes('\\') &&
    path.split('/').every((part) => part !== '' && part !== '.' && part !== '..')
  );
}

/**
 * Only in the folder: a file or folder whose name starts with a dot, and `node_modules`, which an
 * agent's `npm install` fills with thousands of files that are not the page's.
 */
const folderOnly = (path: string) =>
  path.split('/').some((part) => part.startsWith('.') || part === 'node_modules');

/** The folder's name: the page's title, made safe, then its id so two pages never share one. */
function pageFolderName(title: string, key: string): string {
  const name = [...title]
    .map((char) => (char.charCodeAt(0) < 0x20 ? ' ' : char))
    .join('')
    .replace(/[/\\:*?"<>|]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 60);
  const id = key.split('/')[1]!.slice(-6);
  return `${name || 'Page'} (${id})`;
}

function root(): string {
  return join(app.getPath('userData'), 'Pages');
}

async function listFiles(dir: string): Promise<string[]> {
  const out: string[] = [];
  const walk = async (at: string): Promise<void> => {
    for (const entry of await readdir(at, { withFileTypes: true }).catch(() => [])) {
      if (out.length >= MAX_FILES) return;
      const full = join(at, entry.name);
      if (folderOnly(entry.name)) continue;
      if (entry.isDirectory()) await walk(full);
      else if (entry.isFile()) out.push(relative(dir, full).split(sep).join('/'));
    }
  };
  await walk(dir);
  return out;
}

async function writeInto(mirror: Mirror, changes: readonly PageFolderChange[]): Promise<void> {
  await writeFiles(mirror, changes);
  await keepRecord(mirror);
}

async function writeFiles(mirror: Mirror, changes: readonly PageFolderChange[]): Promise<void> {
  for (const [path, bytes] of changes) {
    if (!safePagePath(path) || folderOnly(path)) continue;
    const full = join(mirror.dir, path);
    if (bytes === null) {
      mirror.known.delete(path);
      await rm(full, { force: true });
      continue;
    }
    const sum = hash(bytes);
    if (mirror.known.get(path) === sum) continue;
    mirror.known.set(path, sum);
    await mkdir(dirname(full), { recursive: true });
    await writeFile(full, bytes);
  }
}

/** Reads the folder after an edit there; sends what changed to the window that opened it. */
async function readBack(mirror: Mirror): Promise<void> {
  mirror.timer = null;
  // The page's own files are read by name too, so a folder past MAX_FILES still sends their edits.
  const paths = [...new Set([...mirror.known.keys(), ...(await listFiles(mirror.dir))])];
  const changes: PageFolderChange[] = [];
  for (const path of paths) {
    const bytes = await readFile(join(mirror.dir, path)).catch(() => null);
    if (!bytes) continue;
    const sum = hash(bytes);
    if (mirror.known.get(path) === sum) continue;
    mirror.known.set(path, sum);
    changes.push([path, new Uint8Array(bytes)]);
  }
  for (const path of [...mirror.known.keys()]) {
    if (existsSync(join(mirror.dir, path))) continue;
    mirror.known.delete(path);
    changes.push([path, null]);
  }
  // Closed while reading (a watcher's read can outlast closePageFolder): leave the folder alone.
  if (changes.length === 0 || mirror.owner.isDestroyed() || mirrors.get(mirror.key) !== mirror) {
    return;
  }
  await keepRecord(mirror);
  mirror.owner.send(EVENT.pageFolderChanged, { key: mirror.key, changes });
}

/** Reads a page's folder now, as its watcher does after an edit there (and tests, which can't wait on FSEvents). */
export async function rereadPageFolder(key: string): Promise<void> {
  const mirror = mirrors.get(key);
  if (mirror) await readBack(mirror);
}

function stop(mirror: Mirror): void {
  mirror.watcher?.close();
  mirror.watcher = null;
  if (mirror.timer) clearTimeout(mirror.timer);
  mirrors.delete(mirror.key);
}

/** The record of the folder and the page as they were when last in step. */
const SYNC_RECORD = '.penmoss-sync.json';

async function readRecord(dir: string): Promise<Map<string, string>> {
  try {
    const json = JSON.parse(await readFile(join(dir, SYNC_RECORD), 'utf8')) as unknown;
    if (!json || typeof json !== 'object') return new Map();
    return new Map(
      Object.entries(json as Record<string, unknown>).filter(
        (entry): entry is [string, string] => typeof entry[1] === 'string',
      ),
    );
  } catch {
    return new Map();
  }
}

async function keepRecord(mirror: Mirror): Promise<void> {
  await writeFile(
    join(mirror.dir, SYNC_RECORD),
    JSON.stringify(Object.fromEntries(mirror.known)),
  ).catch(() => undefined);
}

/**
 * Writes a page's files into its folder and keeps it in step for [owner]; answers the folder and
 * what was saved there while Penmoss was closed, for the page to take (`reconcile`).
 */
export async function openPageFolder(
  owner: WebContents,
  key: string,
  title: string,
  files: readonly PageFolderChange[],
): Promise<{ readonly path: string; readonly changes: readonly PageFolderChange[] } | null> {
  if (!KEY.test(key)) return null;
  const old = mirrors.get(key);
  if (old) stop(old);
  const dir = join(root(), pageFolderName(title, key));
  await mkdir(root(), { recursive: true });
  // The page was renamed: its folder under the old title moves, with what was saved in it. A
  // folder is this page's only if its key file says so; one already under the new title stays
  // as it is, and so does the old, so nothing saved in either is lost.
  const suffix = ` (${key.split('/')[1]!.slice(-6)})`;
  for (const name of await readdir(root()).catch(() => [])) {
    const was = join(root(), name);
    if (!name.endsWith(suffix) || was === dir || existsSync(dir)) continue;
    const owner = await readFile(join(was, PAGE_KEY_FILE), 'utf8').catch(() => null);
    if (owner?.trim() === key) await rename(was, dir);
  }
  await mkdir(dir, { recursive: true });
  await writeFile(join(dir, PAGE_KEY_FILE), `${key}\n`);
  const mirror: Mirror = { key, dir, owner, known: new Map(), watcher: null, timer: null };
  const page = new Map(files.flatMap(([path, bytes]) => (bytes ? [[path, hash(bytes)]] : [])));
  const folder = new Map<string, string>();
  const record = await readRecord(dir);
  // The page's own files and the record's are read by name, so a folder past MAX_FILES never
  // reads as having lost them.
  for (const path of new Set([...(await listFiles(dir)), ...page.keys(), ...record.keys()])) {
    if (!safePagePath(path) || folderOnly(path)) continue;
    const bytes = await readFile(join(dir, path)).catch(() => null);
    if (bytes) folder.set(path, hash(bytes));
  }
  const plan = reconcile(page, folder, record);
  const now = new Date();
  for (const path of plan.keepAside) {
    await rename(join(dir, path), join(dir, asideName(path, now))).catch(() => undefined);
  }
  for (const path of plan.removeFromFolder) await rm(join(dir, path), { force: true });
  const byPath = new Map(files);
  await writeInto(
    mirror,
    plan.fromPage.map((path): PageFolderChange => [path, byPath.get(path) ?? null]),
  );
  const changes: PageFolderChange[] = [];
  for (const path of plan.toPage) {
    const bytes = await readFile(join(dir, path)).catch(() => null);
    changes.push([path, bytes ? new Uint8Array(bytes) : null]);
  }
  // Both sides now hold the same: the page's, and what the folder gives it.
  for (const [path, sum] of page) if (!plan.toPage.includes(path)) mirror.known.set(path, sum);
  for (const [path, bytes] of changes) {
    if (bytes) mirror.known.set(path, hash(bytes));
    else mirror.known.delete(path);
  }
  await keepRecord(mirror);
  mirror.watcher = watch(dir, { recursive: true }, (_event, name) => {
    if (name && folderOnly(String(name).split(sep).join('/'))) return;
    if (mirror.timer) clearTimeout(mirror.timer);
    mirror.timer = setTimeout(() => void readBack(mirror), SETTLE_MS);
  });
  mirrors.set(key, mirror);
  owner.once('destroyed', () => {
    if (mirrors.get(key) === mirror) stop(mirror);
  });
  return { path: dir, changes };
}

/** The page changed in the app: its folder follows. False when the folder isn't open. */
export async function writePageFolder(
  owner: WebContents,
  key: string,
  changes: readonly PageFolderChange[],
): Promise<boolean> {
  const mirror = mirrors.get(key);
  if (!mirror || mirror.owner !== owner) return false;
  await writeInto(mirror, changes);
  return true;
}

export function closePageFolder(owner: WebContents, key: string): void {
  const mirror = mirrors.get(key);
  if (mirror && mirror.owner === owner) stop(mirror);
}

function installed(bundle: string): boolean {
  return [
    join('/Applications', bundle),
    join('/System/Applications', bundle),
    join(homedir(), 'Applications', bundle),
  ].some((path) => existsSync(path));
}

/** What this Mac has to open a page's folder with, and the terminals Launch Claude Code offers. */
export function pageFolderApps(): PageFolderApps {
  return {
    vscode: installed('Visual Studio Code.app'),
    terminals: TERMINALS.filter((each) => installed(each.bundle)).map(({ id, name }) => ({
      id,
      name,
    })),
  };
}

async function openWith(args: readonly string[]): Promise<boolean> {
  const done = await boundedExec({ command: '/usr/bin/open', args, timeoutMs: 10_000 });
  return done.kind === 'exit' && done.code === 0;
}

/** Opens a page's folder in [with]; TextEdit opens its entry file. */
export async function openPageFolderIn(
  owner: WebContents,
  key: string,
  using: PageFolderApp,
  entry: string,
): Promise<boolean> {
  const mirror = mirrors.get(key);
  if (!mirror || mirror.owner !== owner) return false;
  if (using === 'finder') return (await shell.openPath(mirror.dir)) === '';
  if (using === 'vscode') return openWith(['-a', 'Visual Studio Code', mirror.dir]);
  const file = safePagePath(entry) ? join(mirror.dir, entry) : mirror.dir;
  return openWith(['-a', 'TextEdit', existsSync(file) ? file : mirror.dir]);
}

/** A shell word, quoted. */
const quoted = (text: string) => `'${text.replace(/'/g, `'\\''`)}'`;

/**
 * Launch Claude Code (PEN-333): [terminal] opens in the page's folder running `claude`, told what
 * the folder is and given the page kind's guide. Its edits reach the page as it saves them.
 */
export async function launchClaudeCode(
  owner: WebContents,
  key: string,
  terminal: TerminalId,
  context: string,
): Promise<boolean> {
  const mirror = mirrors.get(key);
  const known = TERMINALS.find((each) => each.id === terminal);
  if (!mirror || mirror.owner !== owner || !known || !installed(known.bundle)) return false;
  const support = join(root(), '.launch');
  await mkdir(support, { recursive: true });
  const name = key.replace('/', '-');
  const prompt = join(support, `${name}.md`);
  await writeFile(prompt, context.slice(0, 50_000));
  const command = `cd ${quoted(mirror.dir)} && exec claude --append-system-prompt "$(cat ${quoted(prompt)})"`;
  if (terminal === 'terminal' || terminal === 'iterm') {
    // Both run a .command file they're asked to open: a login shell, so `claude` is on its path.
    const script = join(support, `${name}.command`);
    await writeFile(script, `#!/bin/zsh -l\n${command}\n`);
    await chmod(script, 0o700);
    return openWith(['-a', known.name === 'iTerm' ? 'iTerm' : 'Terminal', script]);
  }
  const shellArgs = ['/bin/zsh', '-lc', command];
  const args: Record<Exclude<TerminalId, 'terminal' | 'iterm'>, readonly string[]> = {
    ghostty: [`--working-directory=${mirror.dir}`, '-e', ...shellArgs],
    wezterm: ['start', '--cwd', mirror.dir, '--', ...shellArgs],
    kitty: ['--directory', mirror.dir, ...shellArgs],
    alacritty: ['--working-directory', mirror.dir, '-e', ...shellArgs],
  };
  return openWith(['-na', known.name, '--args', ...args[terminal]]);
}
