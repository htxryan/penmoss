/**
 * Where a git notebook's engine keeps its own copy of the notebook in the Mac app and the Android
 * editor's engine page (T50 G3, G7; A860): an IndexedDB database of its own,
 * `penmoss-git-engine-<id>`, beside the notes store the windows edit (`penmoss-git-<id>`). Its copy is what the engine has taken in, so a change a
 * window stored while no engine ran is still new to it at the next start, and is adopted then as
 * a local change (A851) rather than read in as if it had come from git.
 */
import type { NotebookChange, NotebookSnapshot, NotebookStorage } from '../replica';

/** A small key-value store (IndexedDB in the app; memory in tests). */
export interface EngineKv {
  /** A value is bytes, or plain JSON with no bytes in it: the phone tests' store is files. */
  get(key: string): Promise<unknown>;
  /** Every entry whose key starts with `prefix`. */
  entries(prefix: string): Promise<Array<[string, unknown]>>;
  /** Writes and deletes in one transaction. */
  write(
    puts: ReadonlyArray<readonly [string, unknown]>,
    deletes?: readonly string[],
  ): Promise<void>;
  close?(): void;
}

const META = 'meta';
const WORKSPACE = 'workspace';
/** The WorkspaceDoc's updates since `workspace` was written, each under its number (A2018). */
const WORKSPACE_LATER = 'workspace:later:';
const laterKey = (n: number) => `${WORKSPACE_LATER}${String(n).padStart(6, '0')}`;
const NOTE = 'note:';
/** A note's summary beside its doc (A1792), written in the same transaction. */
const SUMMARY = 'summary:';
const ATTACHMENT = 'attachment:';
/** Each record's `rev` when the engine last took it in, or wrote it (A851). */
const ADOPTED = 'adopted';
/** Each note's change counter (`meta.revs`), which `meta` itself held before A2014. */
const REVS = 'revs';
/** Each rendered file's id by its git blob (`meta.mdIds`), which `meta` held too. */
const MD_IDS = 'mdIds';
/** Beside a value kept for every note (`adopted`, `revs`, `mdIds`): what changed since it was written. */
const LATER = ':later';
/** This many changed notes, and the whole value is written again. */
const MAX_LATER = 1_000;

/**
 * One small value for each note, stored whole and then as what changed since. Written whole at each
 * save, 50,000 of them held the page for a tenth of a second after every pause in typing.
 */
class NoteValues<V extends string | number> {
  /** The whole value as stored, without what came later. */
  private whole: ReadonlyMap<string, V> | null = null;
  /** The record stored last, when it came as one: nothing to compare while it is still that one. */
  private record: Readonly<Record<string, V>> | null = null;

  constructor(
    private readonly kv: EngineKv,
    private readonly key: string,
    /** A value gone from the notebook may stay stored until the whole is written again. */
    private readonly keepsGone = false,
  ) {}

  /** What is stored; null when nothing is. */
  async load(): Promise<Record<string, V> | null> {
    const whole = (await this.kv.get(this.key)) as Record<string, V> | undefined;
    if (!whole) return null;
    this.whole = new Map(Object.entries(whole));
    const later = (await this.kv.get(`${this.key}${LATER}`)) as Record<string, V> | undefined;
    return { ...whole, ...later };
  }

  /** `change`, for values given as a record that is replaced, never changed in place. */
  changeRecord(record: Readonly<Record<string, V>>): ReturnType<NoteValues<V>['change']> {
    if (record === this.record) return { puts: [], stored: () => undefined };
    const { puts, stored } = this.change(new Map(Object.entries(record)));
    return {
      puts,
      stored: () => {
        stored();
        this.record = record;
      },
    };
  }

  /** What to write so that `values` is stored, and what to call once it is. */
  change(values: ReadonlyMap<string, V>): {
    readonly puts: Array<[string, unknown]>;
    readonly stored: () => void;
  } {
    const later = this.whole && laterThan(this.whole, values, this.keepsGone);
    if (later) return { puts: [[`${this.key}${LATER}`, later]], stored: () => undefined };
    const whole = new Map(values);
    return {
      puts: [
        [this.key, Object.fromEntries(whole)],
        [`${this.key}${LATER}`, {}],
      ],
      stored: () => {
        this.whole = whole;
      },
    };
  }
}

/** The values that differ from `whole`; null when they are many, or some are gone and must be. */
function laterThan<V>(
  whole: ReadonlyMap<string, V>,
  values: ReadonlyMap<string, V>,
  keepsGone: boolean,
): Record<string, V> | null {
  const later: Array<[string, V]> = [];
  let kept = 0;
  for (const [id, value] of values) {
    const before = whole.get(id);
    if (before !== undefined) kept++;
    if (before !== value) later.push([id, value]);
    if (later.length > MAX_LATER) return null;
  }
  return keepsGone || kept === whole.size ? Object.fromEntries(later) : null;
}

export class EngineStorage implements NotebookStorage {
  private readonly revs: NoteValues<number>;
  private readonly mdIds: NoteValues<string>;
  private readonly taken: NoteValues<string>;
  readonly keepsLater = true;
  /** The keys under `WORKSPACE_LATER`, oldest first. */
  private workspaceLater: readonly string[] = [];

  constructor(private readonly kv: EngineKv) {
    this.revs = new NoteValues(kv, REVS);
    // By what the file holds, so an entry for a file since changed is never wrong, only unused.
    this.mdIds = new NoteValues(kv, MD_IDS, true);
    this.taken = new NoteValues(kv, ADOPTED);
  }

  async load(): Promise<NotebookSnapshot | null> {
    const meta = (await this.kv.get(META)) as NotebookSnapshot['meta'] | undefined;
    if (!meta) return null;
    const revs = (await this.revs.load()) ?? meta.revs;
    const mdIds = (await this.mdIds.load()) ?? meta.mdIds;
    const workspace = (await this.kv.get(WORKSPACE)) as Uint8Array | undefined;
    const later = await this.kv.entries(WORKSPACE_LATER);
    this.workspaceLater = later.map(([key]) => key).sort();
    const notes = new Map<string, Uint8Array>();
    for (const [key, value] of await this.kv.entries(NOTE)) {
      if (value instanceof Uint8Array) notes.set(key.slice(NOTE.length), value);
    }
    const summaries = new Map<string, unknown>();
    for (const [key, value] of await this.kv.entries(SUMMARY)) {
      summaries.set(key.slice(SUMMARY.length), value);
    }
    return {
      workspace: workspace ?? null,
      workspaceLater: later.flatMap(([, value]) => (value instanceof Uint8Array ? [value] : [])),
      notes,
      meta: { ...meta, revs, mdIds },
      summaries,
    };
  }

  async save(change: NotebookChange): Promise<void> {
    const revs = this.revs.change(change.revs ?? new Map(Object.entries(change.meta.revs)));
    const mdIds = this.mdIds.changeRecord(change.meta.mdIds);
    const puts: Array<[string, unknown]> = [
      [META, { ...change.meta, revs: {}, mdIds: {} }],
      ...revs.puts,
      ...mdIds.puts,
    ];
    const deletes: string[] = [];
    let workspaceLater = this.workspaceLater;
    if (change.workspace) {
      puts.push([WORKSPACE, change.workspace]);
      deletes.push(...workspaceLater);
      workspaceLater = [];
    } else if (change.workspaceLater) {
      const last = workspaceLater.at(-1);
      const next = last === undefined ? 0 : Number(last.slice(WORKSPACE_LATER.length)) + 1;
      const added = change.workspaceLater.map((update, i) => [laterKey(next + i), update] as const);
      puts.push(...added.map(([key, update]): [string, unknown] => [key, update]));
      workspaceLater = [...workspaceLater, ...added.map(([key]) => key)];
    }
    for (const [id, bytes] of change.notes) {
      if (bytes) puts.push([`${NOTE}${id}`, bytes]);
      else deletes.push(`${NOTE}${id}`);
    }
    for (const [id, summary] of change.summaries ?? []) {
      if (summary) puts.push([`${SUMMARY}${id}`, summary]);
      else deletes.push(`${SUMMARY}${id}`);
    }
    await this.kv.write(puts, deletes);
    this.workspaceLater = workspaceLater;
    revs.stored();
    mdIds.stored();
  }

  async readAttachment(file: string): Promise<Uint8Array | null> {
    const bytes = await this.kv.get(`${ATTACHMENT}${file}`);
    return bytes instanceof Uint8Array ? bytes : null;
  }

  async writeAttachment(file: string, bytes: Uint8Array): Promise<void> {
    await this.kv.write([[`${ATTACHMENT}${file}`, bytes]]);
  }

  async adopted(): Promise<Map<string, string>> {
    return new Map(Object.entries((await this.taken.load()) ?? {}));
  }

  async setAdopted(adopted: ReadonlyMap<string, string>): Promise<void> {
    const { puts, stored } = this.taken.change(adopted);
    await this.kv.write(puts);
    stored();
  }
}

/** How many entries one read of the database takes. */
const ENTRIES_PART = 2_000;

/** The engine's database for a notebook. */
export const engineDbName = (notebookId: string) => `penmoss-git-engine-${notebookId}`;

/** An `EngineKv` over IndexedDB. */
export async function idbEngineKv(name: string): Promise<EngineKv> {
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(name, 1);
    request.onupgradeneeded = () => {
      if (!request.result.objectStoreNames.contains('kv')) request.result.createObjectStore('kv');
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error(`Could not open ${name}`));
  });
  // Removing the notebook deletes this database (forget.ts): let it go.
  db.onversionchange = () => db.close();
  const done = (transaction: IDBTransaction) =>
    new Promise<void>((resolve, reject) => {
      transaction.oncomplete = () => resolve();
      transaction.onerror = () => reject(transaction.error ?? new Error('IndexedDB write failed'));
      transaction.onabort = () => reject(transaction.error ?? new Error('IndexedDB write aborted'));
    });
  return {
    get: (key) =>
      new Promise((resolve, reject) => {
        const request = db.transaction('kv').objectStore('kv').get(key);
        request.onsuccess = () => resolve(request.result as unknown);
        request.onerror = () => reject(request.error ?? new Error('IndexedDB read failed'));
      }),
    entries: (prefix) =>
      new Promise((resolve, reject) => {
        const out: Array<[string, unknown]> = [];
        const store = db.transaction('kv').objectStore('kv');
        const end = `${prefix}￿`;
        // Many at a time: a cursor's turn per entry took seconds at 50,000 notes.
        const next = (from: string, open: boolean) => {
          const range = IDBKeyRange.bound(from, end, open);
          const keys = store.getAllKeys(range, ENTRIES_PART);
          const values = store.getAll(range, ENTRIES_PART);
          const failed = (request: IDBRequest) => () =>
            reject(request.error ?? new Error('IndexedDB read failed'));
          keys.onerror = failed(keys);
          values.onerror = failed(values);
          values.onsuccess = () => {
            for (const [i, key] of keys.result.entries()) {
              out.push([key as string, values.result[i] as unknown]);
            }
            if (keys.result.length < ENTRIES_PART) resolve(out);
            else next(keys.result.at(-1) as string, true);
          };
        };
        next(prefix, false);
      }),
    write: async (puts, deletes = []) => {
      const transaction = db.transaction('kv', 'readwrite');
      const store = transaction.objectStore('kv');
      for (const [key, value] of puts) store.put(value, key);
      for (const key of deletes) store.delete(key);
      await done(transaction);
    },
    close: () => db.close(),
  };
}

/** An `EngineKv` in memory (tests). */
export function memoryEngineKv(map = new Map<string, unknown>()): EngineKv & {
  readonly map: Map<string, unknown>;
} {
  return {
    map,
    get: (key) => Promise.resolve(map.get(key)),
    entries: (prefix) =>
      Promise.resolve(
        [...map].filter(([key]) => key.startsWith(prefix)).sort(([a], [b]) => (a < b ? -1 : 1)),
      ),
    write: (puts, deletes = []) => {
      for (const [key, value] of puts) map.set(key, value);
      for (const key of deletes) map.delete(key);
      return Promise.resolve();
    },
  };
}
