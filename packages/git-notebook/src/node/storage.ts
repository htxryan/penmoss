/**
 * A notebook's local state in files (T50 G2): what the CLI and the local MCP keep in
 * `~/.penmoss/git/<localId>/state/`. Every file is written to a sibling and renamed over, so a
 * crash leaves the old file or the new one, never half of one.
 *
 * Saves are ordered so a crash anywhere loses nothing (A821): first the bookkeeping, with the
 * last head it had before and every dirty mark of both; then the docs; then the bookkeeping
 * again. A crash in between makes the next sync read logs it already has (merging them again
 * changes nothing) and recompute own files for notes that may not have changed (which finds
 * nothing new), never skip a change.
 */
import { constants } from 'node:fs';
import { mkdir, open, readdir, readFile, rename, rm, stat } from 'node:fs/promises';
import { join } from 'node:path';
import {
  EMPTY_META,
  type NotebookChange,
  type NotebookMeta,
  type NotebookSnapshot,
  type NotebookStorage,
} from '../replica';

const NOTE_ID = /^[0-9A-Z]{26}$/;
const NOTE_FILE = /^([0-9A-Z]{26})\.yjs$/;
const ATTACHMENT_FILE = /^[0-9a-f]{64}\.[a-z0-9]{1,10}$/;
/** How many notes' files are read or written at once (A2037). */
const FILES_AT_ONCE = 32;

const NOTHING = new Uint8Array();

export class FileStorage implements NotebookStorage {
  private meta: NotebookMeta | null = null;
  /**
   * The notes' summaries (A1792), all in one file (`summaries.json`): read whole at every start,
   * where a file each would double the files read. Each names the bytes it was made from, so one
   * a crash or another process left behind its doc is never used.
   */
  private summaries = new Map<string, unknown>();
  /** Raised on every save; another process that sees it change reloads (`generation`). */
  private saves = 0;

  constructor(readonly dir: string) {}

  private get state(): string {
    return join(this.dir, 'state');
  }

  private notePath(id: string): string {
    return join(this.state, 'notes', `${id}.yjs`);
  }

  private async readMeta(): Promise<{ meta: NotebookMeta; saves: number } | null> {
    const text = await ifMissing(readFile(join(this.state, 'meta.json'), 'utf8'), null);
    if (text === null) return null;
    const parsed = JSON.parse(text) as { meta: NotebookMeta; saves?: number };
    return { meta: { ...EMPTY_META, ...parsed.meta }, saves: parsed.saves ?? 0 };
  }

  /** The bookkeeping alone, without reading a note: null when nothing is stored. */
  async loadMeta(): Promise<NotebookMeta | null> {
    return (await this.readMeta())?.meta ?? null;
  }

  async load(): Promise<NotebookSnapshot | null> {
    const stored = await this.readMeta();
    if (!stored) return null;
    this.meta = stored.meta;
    this.saves = stored.saves;
    const workspace = await ifMissing(readFile(join(this.state, 'workspace.yjs')), null);
    const names = await ifMissing(readdir(join(this.state, 'notes')), [] as string[]);
    const ids = names.flatMap((name) => NOTE_FILE.exec(name)?.[1] ?? []).sort();
    // In the ids' order, whichever file is read first.
    const notes = new Map<string, Uint8Array>(ids.map((id) => [id, NOTHING]));
    await severalAtOnce(ids, async (id) => {
      notes.set(id, new Uint8Array(await readFile(this.notePath(id))));
    });
    this.summaries = await readSummaries(join(this.state, 'summaries.json'));
    return {
      workspace: workspace ? new Uint8Array(workspace) : null,
      notes,
      meta: this.meta,
      summaries: new Map(this.summaries),
    };
  }

  async save(change: NotebookChange): Promise<void> {
    await mkdir(join(this.state, 'notes'), { recursive: true, mode: 0o700 });
    const before = this.meta;
    const docs = change.workspace !== null || change.notes.size > 0;
    if (docs && before) {
      // Until the docs are written, keep the old head and every mark (see above).
      const dirty = { ...before.dirty, ...change.meta.dirty };
      for (const [id, at] of Object.entries(before.dirty)) {
        dirty[id] = Math.max(at, change.meta.dirty[id] ?? 0);
      }
      await this.writeMeta({
        ...change.meta,
        lastHead: before.lastHead,
        dirty,
        workspaceDirty: before.workspaceDirty || change.meta.workspaceDirty,
        ownClients: [...new Set([...before.ownClients, ...change.meta.ownClients])].sort(
          (a, b) => a - b,
        ),
      });
    }
    if (change.workspace) await atomicWrite(join(this.state, 'workspace.yjs'), change.workspace);
    await severalAtOnce([...change.notes], async ([id, bytes]) => {
      if (!NOTE_ID.test(id)) throw new Error(`Not a note id: ${id}`);
      if (bytes === null) await rm(this.notePath(id), { force: true });
      else await atomicWrite(this.notePath(id), bytes, true);
    });
    if (change.summaries && change.summaries.size > 0) {
      for (const [id, summary] of change.summaries) {
        if (summary === null) this.summaries.delete(id);
        else this.summaries.set(id, summary);
      }
      await atomicWrite(
        join(this.state, 'summaries.json'),
        new TextEncoder().encode(JSON.stringify(Object.fromEntries(this.summaries))),
      );
    }
    await this.writeMeta(change.meta);
    this.meta = change.meta;
  }

  private async writeMeta(meta: NotebookMeta): Promise<void> {
    this.saves++;
    await atomicWrite(
      join(this.state, 'meta.json'),
      new TextEncoder().encode(`${JSON.stringify({ saves: this.saves, meta })}\n`),
    );
  }

  /**
   * Whether the clone's state has the note (in Trash or not), read without opening it or taking
   * its lock: the CLI finds a full id's notebook this way (PEN-158).
   */
  async holdsNote(id: string): Promise<boolean> {
    if (!NOTE_ID.test(id)) return false;
    return ifMissing(
      stat(this.notePath(id)).then((s) => s.isFile()),
      false,
    );
  }

  /** How many saves the files hold: another process changed them when it moves. */
  async generation(): Promise<number> {
    return (await this.readMeta())?.saves ?? 0;
  }

  async readAttachment(file: string): Promise<Uint8Array | null> {
    if (!ATTACHMENT_FILE.test(file)) return null;
    const bytes = await ifMissing(readFile(join(this.dir, 'attachments', file)), null);
    return bytes ? new Uint8Array(bytes) : null;
  }

  async writeAttachment(file: string, bytes: Uint8Array): Promise<void> {
    if (!ATTACHMENT_FILE.test(file)) throw new Error(`Not an attachment file name: ${file}`);
    await mkdir(join(this.dir, 'attachments'), { recursive: true, mode: 0o700 });
    await atomicWrite(join(this.dir, 'attachments', file), bytes);
  }

  /** Bytes on disk (Status): the state and the attachments, not the git clone. */
  async bytes(): Promise<number> {
    let total = 0;
    const walk = async (dir: string): Promise<void> => {
      for (const entry of await readdir(dir, { withFileTypes: true }).catch(() => [])) {
        const path = join(dir, entry.name);
        if (entry.isDirectory()) await walk(path);
        // A save's temporary file can be renamed between the listing and here: it isn't there now.
        else total += (await stat(path).catch(() => null))?.size ?? 0;
      }
    };
    await walk(this.state);
    await walk(join(this.dir, 'attachments'));
    return total;
  }
}

/**
 * What `read` gives, or `fallback` when the file isn't there. Every other error (a permission,
 * an I/O error, too many open files) is thrown: read as "nothing stored", it would open a fresh
 * replica whose first save writes over the store, and every change not yet pushed would go.
 */
async function ifMissing<T, F>(read: Promise<T>, fallback: F): Promise<T | F> {
  try {
    return await read;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return fallback;
    throw error;
  }
}

/** The summaries in `path`: none when it is missing or is not a JSON object. */
async function readSummaries(path: string): Promise<Map<string, unknown>> {
  const text = await ifMissing(readFile(path, 'utf8'), null);
  if (text === null) return new Map();
  try {
    const parsed: unknown = JSON.parse(text);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return new Map();
    return new Map(Object.entries(parsed as Record<string, unknown>));
  } catch {
    // Unreadable: the docs are decoded instead, and the next save writes it again.
    return new Map();
  }
}

/**
 * Runs `work` on every item, `FILES_AT_ONCE` at a time. The first failure is thrown, once the
 * work already begun has ended: a write still going would land over what the next save writes.
 */
async function severalAtOnce<T>(
  items: readonly T[],
  work: (item: T) => Promise<void>,
): Promise<void> {
  let next = 0;
  let failure: { readonly error: unknown } | null = null;
  const lane = async () => {
    while (next < items.length && !failure) {
      try {
        await work(items[next++]!);
      } catch (error) {
        failure ??= { error };
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(FILES_AT_ONCE, items.length) }, lane));
  if (failure) throw (failure as { readonly error: unknown }).error;
}

/**
 * Writes a sibling file (0600) and renames it over `path`. `ofMany`: one of a save's notes, whose
 * bookkeeping is written after them all. On a Mac, `sync` empties the drive's whole cache each
 * time (F_FULLFSYNC, 4 ms and more), so 50,000 notes took minutes: a note goes to the drive as it
 * is written (O_DSYNC), and the bookkeeping's own `sync` then makes them all last before any of
 * them counts (A2037).
 */
async function atomicWrite(path: string, bytes: Uint8Array, ofMany = false): Promise<void> {
  const temporary = `${path}.${process.pid}.${Math.random().toString(36).slice(2)}.tmp`;
  const through = ofMany && process.platform === 'darwin';
  const { O_WRONLY, O_CREAT, O_EXCL, O_DSYNC } = constants;
  const handle = await open(
    temporary,
    O_WRONLY | O_CREAT | O_EXCL | (through ? O_DSYNC : 0),
    0o600,
  );
  try {
    await handle.writeFile(bytes);
    if (!through) await handle.sync();
  } finally {
    await handle.close();
  }
  await rename(temporary, path);
}
