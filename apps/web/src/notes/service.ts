/**
 * A source's notes (A7, T8; T59): one IndexedDB store holding a full replica of every note of a
 * git notebook, the note list, creating, deleting and opening notes, and the sync state its
 * engine reports (A860).
 *
 * Opening a note is local-first: the replica is restored from IndexedDB and shown at once. A
 * note whose local write is still in flight (just created, or just closed) opens from memory: its
 * editor exists before the next keystroke, and it never reads back a record older than its last
 * edit. Each open note's `ReplicaKeeper` writes its changes back to the store (A1031); the
 * notebook's engine commits and pushes what is stored, and writes what it pulls into the store,
 * which the open notes read in (`pullStored`).
 *
 * Images (T10) live in the same store: `attachments` adds them and shows them from local bytes.
 */
import { ulid } from '@penmoss/core/ids';
import {
  findKeyConflicts,
  nextKeyForPrefix,
  parseNoteKey,
  parseTitleKeyPrefix,
} from '@penmoss/core/keys';
import type { DocJson, KeyRef, NoteLink } from '@penmoss/core/links';
import type { ExtractedTask } from '@penmoss/core/tasks';
import { type NoteText } from '../store/idb';
import { type NoteMeta, type NoteRecord, valuesField } from '@penmoss/model/record';
import { createdOf, toMeta } from '@penmoss/model/records';
import { Attachments } from '../store/attachments';
import { ReplicaKeeper, type ReplicaSnapshot } from '../store/keeper';
import type { BaseDefinition, BaseNote } from '@penmoss/core/bases';
import { writeBase } from '@penmoss/model/base';
import { itemSearchText, setItemExt, writeItemText, type PluginKind } from '@penmoss/model/item';
import {
  initNote,
  isNoteKind,
  isoWithOffset,
  readKey,
  readTitle,
  setKey,
  setTitle,
  type NoteKind,
} from '@penmoss/model/note';
import { periodicNoteId, periodicSalt, type PeriodKind } from '@penmoss/core/periodic';
import {
  fillRecord,
  linksField,
  needsLinks,
  needsValues,
  newRev,
  recordFromUpdates,
} from '@penmoss/model/records';
import { type TagChange } from '@penmoss/model/tags';
import { bodyJson, createYjs14Replica } from '@penmoss/model/yjs14';
import { applyLive, mergeNotes, sameListing, type LiveNote, type NoteListEntry } from './list';
import { changeOptions } from './option-changes';
import {
  deletePropertyEverywhere,
  renamePropertyEverywhere,
  type PropertyDeleted,
  type PropertyRenamed,
} from './property-changes';
import { TagChanges } from './tag-changes';
import {
  type AppSyncState,
  type LocalLinks,
  type LocalNotes,
  type LocalSyncBackend,
  type LocalSyncState,
  type NoteRegistry,
  type NotesOptions,
  type StoreHooks,
  type TagChangeResult,
  isReserved,
} from './service-types';
import { OpenNote } from './open-note';
import { EmbedWatcher, type EmbeddedNote } from './embed-watcher';
import { untilStored } from './until-stored';
import { Trash, type TrashEntry } from './trash';
import { browserOnline, browserPersist, followPage } from './page-follow';

/** A new plugin item (PEN-296): its kind, the extension it renders with, its first text files. */
export interface NewItem {
  readonly kind: PluginKind;
  readonly ext: string;
  readonly files: Readonly<Record<string, string>>;
}

const INITIAL_SYNC: AppSyncState = { phase: 'syncing', pending: 0, detail: null };

/** The source of a closed note's in-flight snapshot kept as the page goes (A626, A640). */
const SNAPSHOT_SOURCE = 'snapshot';

/** How often another window's edits (text and time only) re-sort this window's list (T45). */
const LIST_REFRESH_MS = 1000;
/** How often typing in a note's body moves its edit time in the lists (PEN-205). */
const EDITED_DELAY_MS = 1000;

export class Notes {
  /** Images in notes (T10): stored here, shown from local bytes. */
  readonly attachments: Attachments;
  /** Whether the browser agreed not to evict local storage (null until asked). */
  persisted: boolean | null = null;
  private readonly openStore: (hooks: StoreHooks) => Promise<LocalNotes>;
  private readonly registry: NoteRegistry | undefined;
  private readonly online: () => boolean;
  private readonly persistStorage: () => Promise<boolean>;
  /** Tag renames, merges and deletes, one batch at a time (T18). */
  private readonly tags = new TagChanges({
    localStore: () => this.localStore(),
    refreshLocal: () => this.refreshLocal(),
    listed: () => this.entries,
    openDoc: (id) =>
      [...this.open].find((note) => note.id === id && note.isLoaded)?.replica.doc ?? null,
    isReserved: (id) => isReserved(id),
  });
  /** Other keepers flushed with the notes, e.g. the workspace's. */
  private readonly watched = new Set<ReplicaKeeper>();
  /** A list refresh for another window's edits, at most once a second (T45). */
  private listTimer: ReturnType<typeof setTimeout> | null = null;
  private store: Promise<LocalNotes> | null = null;
  /** The store once open, for the page-hide write (A626). */
  private opened: LocalNotes | null = null;
  private local = new Map<string, NoteMeta>();
  private readonly live = new Map<string, LiveNote>();
  /** Edit times held back from the list for up to a second (`noteChanged`). */
  private readonly editedAt = new Map<string, number>();
  private editedTimer: ReturnType<typeof setTimeout> | null = null;
  private readonly open = new Set<OpenNote>();
  /** Notes deleted here, hidden at once (their records follow). */
  private readonly deleted = new Set<string>();
  /** Local writes in flight per note. */
  private readonly writes = new Map<string, Promise<void>>();
  /** The latest state of each note with a write in flight (see OpenNote's snapshot). */
  private readonly inMemory = new Map<string, ReplicaSnapshot>();
  private readonly listeners = new Set<() => void>();
  private readonly syncListeners = new Set<() => void>();
  private readonly pulledListeners = new Set<(ids: readonly string[]) => void>();
  /** Notes shown in embeds (T13), opened live while any embed shows them. */
  private readonly embedded = new Map<string, EmbeddedNote>();
  /** Follows notes for embeds (embed-watcher.ts). */
  private readonly embeds = new EmbedWatcher((id) => this.openNote(id), this.embedded);
  /** Deleting to Trash, restoring and deleting for good (T21, trash.ts). */
  private readonly bin = new Trash({
    localStore: () => this.localStore(),
    refreshLocal: () => this.refreshLocal(),
    listed: () => this.local.values(),
    registry: () => this.registry,
    backend: () => this.backend,
    deleted: () => this.deleted,
    openLoaded: (id) => [...this.open].find((note) => note.id === id && note.isLoaded),
    settled: (id) => this.settled(id),
    changed: () => this.changed(),
  });
  private entries: NoteListEntry[] = [];
  private sync: AppSyncState = INITIAL_SYNC;
  private loaded = false;
  /** `refreshLocal`'s reads: how many started, and the latest one whose result is in `local`. */
  private localReads = 0;
  private localApplied = 0;
  private focusTitleOf: string | null = null;
  private focusBodyOf: string | null = null;
  /** Where the body asked for above puts its caret (PEN-363); null: at its start. */
  private focusBodyAt: number | null = null;
  private stopped: (() => void) | null = null;
  /** The running pass of `fillLinks`, if any. */
  private linksFilling: Promise<void> | null = null;
  private storageProblem: string | null = null;
  /** The git notebook's sync (A860). */
  private readonly backend: LocalSyncBackend;
  /** The salt of this source's derived ids (A820). */
  readonly periodicSalt: string;
  private readonly isPurged: (id: string) => boolean;
  /** Whether bare keys link (the Note Keys plugin, PEN-389). */
  private readonly bareKeys: () => boolean;

  constructor(options: NotesOptions) {
    this.backend = options.backend;
    this.bareKeys = options.bareKeys ?? (() => true);
    this.periodicSalt = options.periodicSalt;
    this.isPurged = options.isPurged ?? (() => false);
    this.openStore = options.openStore;
    this.registry = options.registry;
    this.online = options.online ?? browserOnline;
    this.persistStorage = options.persistStorage ?? browserPersist;
    this.attachments = new Attachments({
      store: () => this.localStore(),
      ...(options.attachments ? { elsewhere: options.attachments } : {}),
    });
  }

  /** How the source's sync stands (its engine's, A860). */
  localSync(): LocalSyncState {
    return this.backend.state();
  }

  /**
   * The id of a period's daily or weekly note in this source (T19): salted within the git
   * notebook (A820), and past any id deleted for good there (`<salt>#2`, …, A828).
   */
  periodicId(kind: PeriodKind, period: string): string {
    return periodicNoteId(kind, period, this.saltOf(kind, period));
  }

  /** The salt of a period's note in this source (what makes the note's document match its id). */
  private saltOf(kind: PeriodKind, period: string): string {
    return periodicSalt(kind, period, this.periodicSalt, this.isPurged);
  }

  /** The shared local store (the workspace keeps its record in it too, T7). */
  openLocal(): Promise<LocalNotes> {
    return this.localStore();
  }

  /** Flushes another keeper with the notes (the workspace's), and on a version change. */
  watchKeeper(keeper: ReplicaKeeper): () => void {
    this.watched.add(keeper);
    return () => this.watched.delete(keeper);
  }

  /** Opens the local store and loads the list, and follows the engine's sync. Idempotent. */
  start(): Promise<void> {
    if (!this.stopped) {
      this.stopped = followPage({
        saveAllOnUnload: () => this.saveAllOnUnload(),
        saveAll: () => this.saveAll(),
        syncChanged: () => this.syncChanged(),
        backend: this.backend,
        localStore: () => this.localStore(),
        pullStored: (ids) => this.pullStored(ids),
      });
      if (this.persisted === null) {
        this.persistStorage().then(
          (persisted) => (this.persisted = persisted),
          () => (this.persisted = false),
        );
      }
      this.syncChanged();
    }
    return this.refreshLocal().then(() => {
      // A tag rename the last session did not finish (the window closed) completes now.
      void this.tags.resume();
    });
  }

  stop(): void {
    this.stopped?.();
    this.stopped = null;
    if (this.listTimer) clearTimeout(this.listTimer);
    this.listTimer = null;
    if (this.editedTimer) clearTimeout(this.editedTimer);
    this.editedTimer = null;
  }

  /**
   * Writes every open note now, and waits for writes in flight (when the page is hidden, and
   * before the Mac app closes its window or quits, T29).
   */
  async saveAll(): Promise<void> {
    const writes = [
      ...[...this.open].map((note) => note.saveNow()),
      ...[...this.watched].map((keeper) => keeper.saveNow()),
      ...this.writes.values(),
    ];
    await Promise.all(writes.map((write) => write.catch(() => undefined)));
  }

  /**
   * The page is going (`pagehide`, A626): what the store lacks of every open note, every watched
   * document (the workspace) and every closed note whose write is still in flight is kept in
   * this event, synchronously, so a reload or a closed window keeps the last change. The store
   * merges it in when it next opens.
   */
  saveAllOnUnload(): void {
    for (const note of this.open) note.saveOnUnload();
    for (const keeper of this.watched) keeper.saveOnUnload();
    const store = this.opened;
    if (!store?.putOnUnload) return;
    // Kept under their own source even when the note is open again: an embed of it, or an editor
    // restored from the snapshot with no edits since, keeps nothing of it (A640).
    for (const [id, snapshot] of this.inMemory) {
      store.putOnUnload({
        noteId: id,
        engine: 'yjs14',
        source: SNAPSHOT_SOURCE,
        update: snapshot.update,
        whole: true,
        unsynced: snapshot.unsynced,
        updatedAt: snapshot.updatedAt ?? Date.now(),
      });
    }
  }

  /**
   * Picks up what another writer stored (T30's capture window; T45's windows, A711; the engine,
   * A860): the note list, and the changes to notes open here. `ids` names the records written;
   * null reads everything.
   */
  async pullStored(ids: readonly string[] | null = null): Promise<void> {
    const wanted = ids ? new Set(ids) : null;
    if (ids) for (const listener of this.pulledListeners) listener(ids);
    // Open notes only: the page pulls the workspace itself.
    await Promise.all(
      [...this.open]
        .filter((note) => !wanted || wanted.has(note.id))
        .map((note) => note.keeper.pullStored().catch(() => false)),
    );
    const store = await this.localStore();
    if (!wanted || !store.getMeta || !this.loaded) {
      await this.refreshLocal();
      return;
    }
    // Only the named notes' list entries: a window reads them on every write of another.
    let listChanged = false;
    for (const id of wanted) {
      const meta = await store.getMeta(id);
      const before = this.local.get(id);
      if (meta) this.local.set(id, meta);
      else this.local.delete(id);
      if (!before || !meta || !sameListing(before, meta)) listChanged = true;
    }
    // A title, tag, link or Trash change shows at once; an edit's text and time (every write
    // while typing) re-sort the list at most once a second.
    if (listChanged) this.listChangedNow();
    else this.listChangedSoon();
  }

  private listChangedNow(): void {
    if (this.listTimer) clearTimeout(this.listTimer);
    this.listTimer = null;
    this.changed();
  }

  private listChangedSoon(): void {
    this.listTimer ??= setTimeout(() => {
      this.listTimer = null;
      this.changed();
    }, LIST_REFRESH_MS);
  }

  /**
   * Tells `listener` which records another writer stored (another window, or this notebook's
   * engine after a pull), as they are read in. AI Descriptions (PEN-161) describes them too.
   */
  onPulled(listener: (ids: readonly string[]) => void): () => void {
    this.pulledListeners.add(listener);
    return () => this.pulledListeners.delete(listener);
  }

  /** Tells `listener` which records this window stored, as it stores them (T45, A711). */
  onStored(listener: (ids: readonly string[]) => void): () => void {
    let off: (() => void) | null = null;
    let cancelled = false;
    this.localStore().then(
      (store) => {
        if (!cancelled) off = store.onWrite?.(listener) ?? null;
      },
      () => undefined,
    );
    return () => {
      cancelled = true;
      off?.();
    };
  }

  /** True once the local list has been read. */
  get isLoaded(): boolean {
    return this.loaded;
  }

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  /** The list, newest first (a stable reference between changes). */
  list = (): NoteListEntry[] => this.entries;

  subscribeSync = (listener: () => void): (() => void) => {
    this.syncListeners.add(listener);
    return () => this.syncListeners.delete(listener);
  };

  /** The source's sync state (a stable reference between changes). */
  syncState = (): AppSyncState => this.sync;

  async refreshLocal(): Promise<void> {
    const read = ++this.localReads;
    const metas = await (await this.localStore()).listMeta();
    // Reads overlap (every stored write starts one) and a long list can take a while: one that
    // started earlier and ends later holds older records, and must not put them back. It did:
    // a note closed a moment after it was made went back to its first, untitled record once
    // its live title was dropped, and showed as Untitled in the list and in ⌘E.
    if (read < this.localApplied) return;
    this.localApplied = read;
    this.local = new Map(metas.map((meta) => [meta.noteId, meta]));
    this.loaded = true;
    this.changed();
    this.fillLinks();
  }

  /**
   * Fills in, in the background, what records stored by an older build lack: the links of notes
   * stored before T16 (or with an older `LINKS_VERSION`), and the property values and kind of
   * notes stored before B5 (an older `VALUES_VERSION`). Once each, stored in the record, one note
   * at a time so the page stays responsive. Their links show in the graph and Backlinks, and
   * their values in bases, as they come; a note with none is never revisited.
   */
  private fillLinks(): void {
    if (this.linksFilling) return;
    const stale = (record: NoteMeta | NoteRecord) =>
      (!record.deleted && needsLinks(record)) || needsValues(record);
    const pending = [...this.local.values()].filter(stale);
    if (pending.length === 0) return;
    this.linksFilling = (async () => {
      const store = await this.localStore();
      let found = false;
      for (const { noteId } of pending) {
        const stored = await store.update(noteId, (current) =>
          current && stale(current) ? fillRecord(current) : null,
        );
        if (stored) {
          const before = this.local.get(noteId);
          const meta = toMeta(stored);
          this.local.set(noteId, meta);
          // Links to draw, or values and kinds the list now carries for bases.
          found ||=
            Boolean(stored.links?.length) ||
            meta.properties !== undefined ||
            (meta.kind ?? 'note') !== (before?.kind ?? 'note');
        }
        await new Promise((resolve) => setTimeout(resolve, 0));
      }
      if (found) this.changed();
    })()
      .catch((error: unknown) => console.warn('[notes] could not index older notes’ links', error))
      .finally(() => {
        this.linksFilling = null;
      });
  }

  /**
   * Whether `id` is a note of this source: on this device (trashed included) or made here this
   * session. Null while the local list is still being read. Opening an id nobody has would make
   * a new, empty note under it, so a link to one shows "Note Not Found" instead.
   */
  knows = (id: string): boolean | null => {
    if (this.local.has(id) || this.live.has(id)) return true;
    if (!this.loaded) return null;
    return false;
  };

  /** What a known id is (PEN-27): a base opens as a base. Null when it isn't listed yet. */
  kindOf = (id: string): NoteKind | null =>
    this.local.get(id)?.kind ?? this.live.get(id)?.kind ?? (this.local.has(id) ? 'note' : null);

  /**
   * Creates an empty note on this device and returns its id at once; the IndexedDB write
   * finishes in the background (`settled`). Its title field takes focus when it opens.
   */
  create(
    now: Date = new Date(),
    options: {
      readonly title?: string;
      readonly focus?: boolean;
      /** Folder this note is being filed in (used to auto-assign sequential keys). */
      readonly folderId?: string | null;
      /** Explicit sequential key, overriding folder counter (`null` suppresses auto-key). */
      readonly key?: string | null;
      /** Makes a base with this definition instead of a note (PEN-27). */
      readonly base?: BaseDefinition;
      /** Makes a plugin's item instead (PEN-296): its kind, extension and first text files. */
      readonly item?: NewItem;
    } = {},
  ): string {
    const id = ulid(now.getTime());
    const title = options.title?.replace(/[\r\n]+/g, ' ').trim() ?? '';
    const replica = createYjs14Replica();
    const kind: NoteKind = options.item ? options.item.kind : options.base ? 'base' : 'note';
    let assignedKey: string | null = null;
    if (typeof options.key === 'string') {
      const parsed = parseNoteKey(options.key);
      if (parsed) {
        assignedKey = parsed.key;
        const counter =
          options.folderId !== undefined ? this.registry?.keyCounterFor?.(options.folderId) : null;
        if (counter && counter.prefix === parsed.prefix) {
          this.registry?.raiseKeyFloor?.(counter.folderId, parsed.number);
        }
      }
    } else if (options.key === undefined && kind === 'note' && options.folderId !== undefined) {
      const counter = this.registry?.keyCounterFor?.(options.folderId);
      if (counter) {
        const next = this.nextKeyFor(counter.prefix, counter.floor);
        assignedKey = next.key;
        this.registry?.raiseKeyFloor?.(counter.folderId, next.number);
      }
    }
    initNote(
      replica.doc,
      { id, ...(assignedKey ? { key: assignedKey } : {}), created: isoWithOffset(now), kind },
      title,
    );
    if (options.base) writeBase(replica.doc, options.base);
    if (options.item) {
      setItemExt(replica.doc, options.item.ext);
      for (const [path, text] of Object.entries(options.item.files)) {
        writeItemText(replica.doc, path, text);
      }
    }
    const record: NoteRecord = {
      noteId: id,
      engine: replica.engine,
      update: replica.encodeStateAsUpdate(),
      stateVector: replica.encodeStateVector(),
      text: options.item ? itemSearchText(replica.doc) : '',
      title,
      ...linksField([]),
      ...valuesField({}, kind, createdOf(replica.doc), assignedKey),
      updatedAt: now.getTime(),
      unsynced: true,
      rev: newRev(),
    };
    replica.destroy();
    // A note created from a link (T16) keeps the focus where it is.
    if (options.focus !== false) this.focusTitleOf = id;
    this.live.set(id, {
      title,
      ...(assignedKey ? { key: assignedKey } : {}),
      updatedAt: record.updatedAt,
      ...(kind !== 'note' ? { kind } : {}),
    });
    this.changed();
    // Only if nothing is stored yet: a retry must not overwrite edits saved meanwhile.
    const written = untilStored(async () =>
      (await this.localStore()).update(id, (current) => (current ? null : record)),
    );
    this.trackWrite(id, written, record);
    void written.then(() => this.refreshLocal());
    return id;
  }

  /**
   * Soft-deletes a note (A16): the flag syncs like any edit and lists hide it. It also leaves
   * the workspace registry (T7).
   */
  deleteNote(id: string, options: { readonly folderId?: string | null } = {}): Promise<void> {
    return this.bin.deleteNote(id, options);
  }

  /** Notes in Trash on this device, newest deletion first (T21), from the last list read. */
  localTrash(metas?: Iterable<NoteMeta>): TrashEntry[] {
    return this.bin.localTrash(metas);
  }

  /** Trash (T21): this source's deleted notes, read from storage. */
  trash(): Promise<TrashEntry[]> {
    return this.bin.trash();
  }

  /**
   * Takes a note out of Trash and files it back in the folder it was deleted from (T21), or where
   * the person chose (`folderId`: a folder, or null for the top level).
   */
  restoreFromTrash(id: string, options: { readonly folderId?: string | null } = {}): Promise<void> {
    return this.bin.restoreFromTrash(id, options);
  }

  /** Deletes a note in Trash for good (T21, A828). */
  purgeFromTrash(id: string): Promise<void> {
    return this.bin.purgeFromTrash(id);
  }

  /** Resolves once this note's local writes in flight have finished. */
  settled(id: string): Promise<void> {
    return (this.writes.get(id) ?? Promise.resolve()).catch(() => undefined);
  }

  /** This window's open copies of a note (T49: Send feedback reads their save state). */
  openCopies(id: string): readonly OpenNote[] {
    return [...this.open].filter((note) => note.id === id && !note.isClosed);
  }

  /**
   * The plain text of every note this window holds open (the editor, kept editors, embeds):
   * Send feedback drops a recent error that quotes any of them (T49, A791). Never sent.
   */
  openTexts(): string[] {
    const texts: string[] = [];
    for (const note of this.open) {
      if (note.isClosed || !note.isLoaded) continue;
      try {
        texts.push(note.replica.plainText());
      } catch {
        // A replica that cannot be read holds nothing to quote.
      }
    }
    return texts;
  }

  /** Opens a note for editing; call `close()` when done. */
  openNote(id: string): OpenNote {
    const note = new OpenNote(id, this, this.localStore(), this.inMemory.get(id));
    // The same note open already in this window (another pane, an embed): kept as one (PEN-368).
    for (const other of this.open) {
      if (other.id === id && !other.isClosed) note.link(other);
    }
    this.open.add(note);
    this.syncChanged();
    return note;
  }

  /** All known sequential keys across live and trashed notes (monotonic allocation). */
  private allKnownKeys(): Array<string | null> {
    const seen = new Map<string, string | null>();
    for (const meta of this.local.values()) {
      if (isReserved(meta.noteId)) continue;
      seen.set(meta.noteId, meta.key ?? null);
    }
    for (const [id, live] of this.live) {
      if (live.key !== undefined) seen.set(id, live.key);
    }
    return [...seen.values()];
  }

  /** Computes the next unused key for `prefix` given a counter `floor`. */
  nextKeyFor(prefix: string, floor: number): { readonly key: string; readonly number: number } {
    return nextKeyForPrefix(prefix, this.allKnownKeys(), floor);
  }

  /** Live duplicate key conflicts (`key -> conflicting live notes`). */
  keyConflicts(): ReadonlyMap<string, readonly NoteListEntry[]> {
    const byId = new Map(this.entries.map((entry) => [entry.id, entry]));
    const raw = findKeyConflicts(this.entries);
    const out = new Map<string, readonly NoteListEntry[]>();
    for (const [key, ids] of raw) {
      const notes = ids
        .map((id) => byId.get(id))
        .filter((entry): entry is NoteListEntry => entry !== undefined);
      if (notes.length > 1) out.set(key, notes);
    }
    return out;
  }

  /** Sets or clears a note's sequential key (open replica if loaded, else stored record). */
  async setNoteKey(id: string, key: string | null): Promise<string | null> {
    const canonical = key === null ? null : (parseNoteKey(key)?.key ?? null);
    if (key !== null && !canonical) throw new Error(`Invalid note key: ${key}`);
    const open = [...this.open].find((note) => note.id === id && !note.isClosed && note.isLoaded);
    if (open) {
      open.replica.doc.transact(() => setKey(open.replica.doc, canonical));
      await open.saveNow();
    } else {
      const store = await this.localStore();
      await store.update(id, (current) => {
        if (!current) return null;
        const replica = createYjs14Replica();
        try {
          replica.applyUpdate(current.update);
          replica.doc.transact(() => setKey(replica.doc, canonical));
          return fillRecord({
            ...current,
            update: replica.encodeStateAsUpdate(),
            stateVector: replica.encodeStateVector(),
            updatedAt: Date.now(),
            unsynced: true,
            rev: newRev(),
          });
        } finally {
          replica.destroy();
        }
      });
      await this.refreshLocal();
    }
    if (canonical) {
      const parsed = parseNoteKey(canonical)!;
      const folderId = this.registry?.folderOf?.(id) ?? null;
      const counter = this.registry?.keyCounterFor?.(folderId);
      if (counter && counter.prefix === parsed.prefix) {
        this.registry?.raiseKeyFloor?.(counter.folderId, parsed.number);
      }
    }
    return canonical;
  }

  /** Reassigns a note to the next unused key from its folder's (or current key's) counter. */
  async reassignNoteKey(id: string): Promise<string> {
    const folderId = this.registry?.folderOf?.(id) ?? null;
    const counter = this.registry?.keyCounterFor?.(folderId);
    const currentKey = this.live.get(id)?.key ?? this.local.get(id)?.key ?? null;
    const currentParsed = currentKey ? parseNoteKey(currentKey) : null;
    const prefix = counter?.prefix ?? currentParsed?.prefix ?? null;
    if (!prefix) throw new Error('No key counter is configured for this note’s folder.');
    const floor = counter && counter.prefix === prefix ? counter.floor : 0;
    const next = this.nextKeyFor(prefix, floor);
    await this.setNoteKey(id, next.key);
    if (counter && counter.prefix === prefix) {
      this.registry?.raiseKeyFloor?.(counter.folderId, next.number);
    }
    return next.key;
  }

  /** Preview or apply opt-in legacy `<PREFIX>-<n>: <title>` extraction for notes in a folder subtree. */
  async migrateFolderKeys(
    noteIds: readonly string[],
    prefix: string | null,
    apply: boolean,
  ): Promise<{
    readonly prefix: string | null;
    readonly floor: number;
    readonly items: ReadonlyArray<{
      readonly id: string;
      readonly key: string;
      readonly oldTitle: string;
      readonly newTitle: string;
    }>;
  }> {
    const candidates: Array<{
      readonly id: string;
      readonly key: string;
      readonly prefix: string;
      readonly number: number;
      readonly oldTitle: string;
      readonly newTitle: string;
    }> = [];
    for (const id of noteIds) {
      const entry = this.entries.find((e) => e.id === id);
      if (!entry || entry.key || !isNoteKind(entry.kind)) continue;
      const parsed = parseTitleKeyPrefix(entry.title, prefix);
      if (!parsed) continue;
      candidates.push({
        id,
        key: parsed.key,
        prefix: parsed.prefix,
        number: parsed.number,
        oldTitle: entry.title,
        newTitle: parsed.trimmedTitle,
      });
    }
    const counts = new Map<string, number>();
    for (const c of candidates) counts.set(c.prefix, (counts.get(c.prefix) ?? 0) + 1);
    let chosen = prefix;
    if (!chosen && counts.size > 0) {
      chosen = [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0]![0];
    }
    const filtered = chosen
      ? candidates
          .filter((c) => c.prefix === chosen)
          .sort((a, b) => a.number - b.number || a.id.localeCompare(b.id))
      : [];
    let maxNum = filtered.reduce((m, item) => Math.max(m, item.number), 0);
    if (chosen) {
      for (const entry of this.entries) {
        if (!entry.key) continue;
        const parsed = parseNoteKey(entry.key);
        if (parsed && parsed.prefix === chosen) maxNum = Math.max(maxNum, parsed.number);
      }
      const firstId = noteIds[0];
      const counter =
        firstId !== undefined && this.registry?.folderOf
          ? this.registry.keyCounterFor?.(this.registry.folderOf(firstId))
          : null;
      if (counter && counter.prefix === chosen) {
        maxNum = Math.max(maxNum, counter.floor);
      }
    }
    if (apply && filtered.length > 0) {
      for (const item of filtered) {
        const open = [...this.open].find(
          (note) => note.id === item.id && !note.isClosed && note.isLoaded,
        );
        if (open) {
          open.replica.doc.transact(() => {
            if (!readKey(open.replica.doc)) setKey(open.replica.doc, item.key);
            if (readTitle(open.replica.doc) === item.oldTitle) {
              setTitle(open.replica.doc, item.newTitle);
            }
          });
          await open.saveNow();
        } else {
          const store = await this.localStore();
          await store.update(item.id, (current) => {
            if (!current) return null;
            const replica = createYjs14Replica();
            try {
              replica.applyUpdate(current.update);
              replica.doc.transact(() => {
                if (!readKey(replica.doc)) setKey(replica.doc, item.key);
                if (readTitle(replica.doc) === item.oldTitle) {
                  setTitle(replica.doc, item.newTitle);
                }
              });
              return fillRecord({
                ...current,
                update: replica.encodeStateAsUpdate(),
                stateVector: replica.encodeStateVector(),
                updatedAt: Date.now(),
                unsynced: true,
                rev: newRev(),
              });
            } finally {
              replica.destroy();
            }
          });
        }
      }
      await this.refreshLocal();
    }
    return {
      prefix: chosen,
      floor: maxNum,
      items: filtered.map(({ id, key, oldTitle, newTitle }) => ({ id, key, oldTitle, newTitle })),
    };
  }

  /**
   * Each listed note's outgoing links, from this device's replica (T16): the Backlinks panel and
   * the graph. Deleted notes link nowhere. Bare key mentions (`PEN-342`) resolve dynamically to
   * live notes holding that key.
   */
  localLinks(): LocalLinks[] {
    const keyOwners = new Map<string, string[]>();
    for (const meta of this.local.values()) {
      if (meta.deleted || meta.kind === 'base') continue;
      if (this.deleted.has(meta.noteId) || isReserved(meta.noteId)) continue;
      const live = this.live.get(meta.noteId);
      const noteKey = live?.key !== undefined ? live.key : (meta.key ?? null);
      if (noteKey) {
        const list = keyOwners.get(noteKey);
        if (list) list.push(meta.noteId);
        else keyOwners.set(noteKey, [meta.noteId]);
      }
    }
    const out: LocalLinks[] = [];
    for (const meta of this.local.values()) {
      // A base links nowhere and is linked from nowhere: it is no note (PEN-27).
      if (meta.deleted || meta.kind === 'base') continue;
      if (this.deleted.has(meta.noteId) || isReserved(meta.noteId)) continue;
      const live = this.live.get(meta.noteId);
      const explicit = live?.links ?? meta.links ?? [];
      const keyRefs = live?.keyRefs ?? meta.keyRefs ?? [];
      const dynamic: NoteLink[] = [];
      if (keyOwners.size > 0 && keyRefs.length > 0 && this.bareKeys()) {
        for (const ref of keyRefs) {
          const targets = keyOwners.get(ref.key);
          if (!targets) continue;
          for (const targetId of targets) {
            if (targetId === meta.noteId) continue;
            dynamic.push({
              noteId: targetId,
              target: ref.key,
              heading: null,
              alias: null,
              embed: false,
              context: ref.context,
            });
          }
        }
      }
      out.push({
        id: meta.noteId,
        title: live?.title ?? meta.title,
        updatedAt: meta.updatedAt,
        unsynced: meta.unsynced,
        // An open note's own, read as it changes, before its stored record catches up.
        links: dynamic.length > 0 ? [...explicit, ...dynamic] : explicit,
        tags: live?.tags ?? meta.tags ?? [],
        attachments: meta.attachments ?? [],
      });
    }
    return out;
  }

  /**
   * Every listed note as a base sees it (PEN-268): its record's values, kind, tags and links (an
   * open note's own, as it changes), bases and Trash left out. `place` gives each its folder path
   * and rendered path, which the workspace knows.
   */
  baseNotes(place: (id: string) => Pick<BaseNote, 'folderPath' | 'path'>): BaseNote[] {
    const out: BaseNote[] = [];
    for (const meta of this.local.values()) {
      // Bases see notes: no base, no plugin item (PEN-296).
      if (meta.deleted || !isNoteKind(meta.kind)) continue;
      if (this.deleted.has(meta.noteId) || isReserved(meta.noteId)) continue;
      const live = this.live.get(meta.noteId);
      const noteKey = live?.key !== undefined ? live.key : (meta.key ?? null);
      out.push({
        id: meta.noteId,
        ...(noteKey ? { key: noteKey } : {}),
        title: live?.title ?? meta.title,
        ...(meta.kind !== undefined ? { kind: meta.kind } : {}),
        ...place(meta.noteId),
        // A record from before its created time was kept reads as made when last changed.
        createdAt: meta.createdAt ?? meta.updatedAt,
        updatedAt: Math.max(meta.updatedAt, live?.updatedAt ?? 0),
        size: meta.bytes,
        tags: live?.tags ?? meta.tags,
        links: live?.links ?? meta.links ?? [],
        properties: meta.properties,
        propertyTypes: meta.propertyTypes,
        ...(meta.picture !== undefined ? { picture: meta.picture } : {}),
      });
    }
    return out;
  }

  /** Every local note's title and text (unlinked mentions, T16). */
  async localTexts(): Promise<NoteText[]> {
    const store = await this.localStore();
    const texts = (await store.listTexts?.()) ?? [];
    return texts.filter(
      (note) =>
        !note.deleted &&
        // An item's words are its pages' text, where no mention can become a link.
        isNoteKind(note.kind) &&
        !this.deleted.has(note.noteId) &&
        !isReserved(note.noteId),
    );
  }

  /**
   * A note's body as JSON (headings for `[[Title#`, T16; embeds, T13): from its open replica,
   * else from this device's copy. Null when there is none.
   */
  async body(id: string): Promise<DocJson | null> {
    const open = [...this.open].find((note) => note.id === id && note.isLoaded);
    if (open) return bodyJson(open.replica.doc);
    const snapshot = this.inMemory.get(id);
    const update = snapshot?.update ?? (await (await this.localStore()).get(id))?.update;
    if (!update) return null;
    const replica = createYjs14Replica();
    try {
      replica.applyUpdate(update);
      return bodyJson(replica.doc);
    } finally {
      replica.destroy();
    }
  }

  /**
   * A note's whole state now (T68: Duplicate, and copies to another notebook): its open
   * replica's, else this device's copy. Null when there is none.
   */
  async stateOf(id: string): Promise<Uint8Array | null> {
    const open = [...this.open].find((note) => note.id === id && note.isLoaded);
    if (open) return open.replica.encodeStateAsUpdate();
    const snapshot = this.inMemory.get(id);
    return snapshot?.update ?? (await (await this.localStore()).get(id))?.update ?? null;
  }

  /**
   * Stores a note made elsewhere as a new note of this notebook (T68: `copyNote`'s record), as
   * `create` stores an empty one: listed at once, written in the background (`settled`). The
   * caller files it in a folder.
   */
  addCopy(record: NoteRecord): string {
    const id = record.noteId;
    this.live.set(id, { title: record.title ?? '', updatedAt: record.updatedAt });
    this.changed();
    const written = untilStored(async () =>
      (await this.localStore()).update(id, (current) => (current ? null : record)),
    );
    this.trackWrite(id, written, record);
    void written.then(() => this.refreshLocal());
    return id;
  }

  /**
   * Follows a note's changes for embeds (T13; embed-watcher.ts): `listener` runs on every change
   * and once the note is loaded. Nothing here writes to the note.
   */
  watchNote(id: string, listener: () => void): () => void {
    return this.embeds.watchNote(id, listener);
  }

  /** Whether the browser thinks it is online. */
  get isOnline(): boolean {
    return this.online();
  }

  /**
   * Makes sure the daily or weekly note of `period` is on this device (T19): one this source
   * holds opens (out of Trash if it was there); otherwise it is created from `template`, with
   * the deterministic update of A4, so a copy another device made offline merges into the same
   * note with one copy of the template. Returns its id.
   */
  async ensurePeriodic(kind: PeriodKind, period: string, template: string): Promise<string> {
    const salt = this.saltOf(kind, period);
    const id = periodicNoteId(kind, period, salt);
    if (this.entries.some((entry) => entry.id === id)) return id;
    const store = await this.localStore();
    const existing = await store.get(id);
    if (existing) {
      // Today's note in Trash comes back rather than opening deleted (T21).
      if (existing.deleted) await this.restoreFromTrash(id);
      else await this.refreshLocal();
      return id;
    }
    const [{ periodicNote }, codec] = await Promise.all([
      import('@penmoss/model/periodic'),
      import('@penmoss/core'),
    ]);
    const note = periodicNote(codec, kind, period, template, salt);
    await store.update(id, (current) =>
      current ? null : recordFromUpdates(id, [note.update], { unsynced: true }),
    );
    this.deleted.delete(id);
    await this.refreshLocal();
    return id;
  }

  /**
   * Changes a note that may not be open (quick capture, T30). A copy open in this window takes
   * the change, so its editor shows it at once; otherwise the note is opened from the local
   * replica, changed, stored and closed. Resolves once the change is stored on this device.
   */
  async editNote(id: string, edit: (doc: OpenNote['replica']['doc']) => void): Promise<void> {
    await this.settled(id);
    const open = [...this.open].reverse().find((note) => note.id === id && !note.isClosed);
    if (open) {
      await open.ready;
      if (!open.isClosed) {
        edit(open.replica.doc);
        await open.flush();
        return;
      }
    }
    const note = this.openNote(id);
    await note.ready;
    edit(note.replica.doc);
    await note.flush();
    note.close();
  }

  /**
   * Asks the note's body to take focus once it opens (the palette and switcher, T20), at `at`
   * when given (a template's `{{cursor}}`, PEN-363), else at its start.
   */
  requestBodyFocus(id: string, at: number | null = null): void {
    this.focusBodyOf = id;
    this.focusBodyAt = at;
  }

  /** Whether the note's body should take focus when it opens (asked once). */
  takeBodyFocus(id: string): boolean {
    if (this.focusBodyOf !== id) return false;
    this.focusBodyOf = null;
    return true;
  }

  /** Where the body's caret goes as it takes focus (asked once, after `takeBodyFocus`). */
  takeBodyCaret(): number | null {
    const at = this.focusBodyAt;
    this.focusBodyAt = null;
    return at;
  }

  /** Whether the note was just created here, so its title field should take focus (asked once). */
  takeTitleFocus(id: string): boolean {
    if (this.focusTitleOf !== id) return false;
    this.focusTitleOf = null;
    return true;
  }

  /**
   * @internal Called by OpenNote on every change. A new title shows at once; a change that only
   * moves the note's edit time (typing in its body) reaches the list at most once a second, so a keystroke never re-renders every list and panel that reads it (PEN-205).
   */
  noteChanged(id: string, title: string, key?: string | null): void {
    const previous = this.live.get(id);
    const sameKey = key === undefined || (previous?.key ?? this.local.get(id)?.key ?? null) === key;
    if (previous && previous.title === title && sameKey) {
      this.editedAt.set(id, Date.now());
      this.editedTimer ??= setTimeout(() => this.flushEdited(), EDITED_DELAY_MS);
      return;
    }
    this.editedAt.delete(id);
    this.setLive(id, {
      ...previous,
      title,
      ...(key !== undefined ? { key } : {}),
      updatedAt: Date.now(),
    });
  }

  /** The edit times that `noteChanged` held back, into the list. */
  private flushEdited(): void {
    if (this.editedTimer) clearTimeout(this.editedTimer);
    this.editedTimer = null;
    const edited = [...this.editedAt];
    this.editedAt.clear();
    for (const [id, updatedAt] of edited) {
      const previous = this.live.get(id);
      if (previous && previous.updatedAt !== updatedAt)
        this.setLive(id, { ...previous, updatedAt });
    }
  }

  /** @internal Called by OpenNote a moment after changes, with the note's tags (T18). */
  noteTagsChanged(id: string, tags: readonly string[]): void {
    const previous = this.live.get(id);
    if (previous?.tags && previous.tags.join(' ') === tags.join(' ')) return;
    const entry = this.entries.find((candidate) => candidate.id === id);
    if (!previous && entry && entry.tags.join(' ') === tags.join(' ')) return;
    this.setLive(id, {
      ...previous,
      title: previous?.title ?? entry?.title ?? '',
      updatedAt: previous?.updatedAt ?? 0,
      tags,
    });
  }

  /** @internal Called by OpenNote with its tags, with the note's links, bare key mentions and tasks (T51, A936, PEN-214). */
  noteLinksChanged(
    id: string,
    links: readonly NoteLink[],
    keyRefs?: readonly KeyRef[],
    tasks?: readonly ExtractedTask[],
  ): void {
    const previous = this.live.get(id);
    const known = previous?.links ?? this.local.get(id)?.links ?? [];
    const knownKeys = previous?.keyRefs ?? this.local.get(id)?.keyRefs ?? [];
    const knownTasks = previous?.tasks ?? this.local.get(id)?.tasks ?? [];
    const sameLinks = JSON.stringify(known) === JSON.stringify(links);
    const sameKeyRefs =
      keyRefs === undefined || JSON.stringify(knownKeys) === JSON.stringify(keyRefs);
    const sameTasks = tasks === undefined || JSON.stringify(knownTasks) === JSON.stringify(tasks);
    if (sameLinks && sameKeyRefs && sameTasks) return;
    const entry = this.entries.find((candidate) => candidate.id === id);
    this.setLive(id, {
      ...previous,
      title: previous?.title ?? entry?.title ?? '',
      updatedAt: previous?.updatedAt ?? 0,
      links,
      ...(keyRefs !== undefined ? { keyRefs } : {}),
      ...(tasks !== undefined ? { tasks } : {}),
    });
  }

  private setLive(id: string, change: LiveNote): void {
    this.live.set(id, change);
    const patched = applyLive(this.entries, id, change);
    if (!patched) return this.changed();
    this.entries = patched;
    this.notify();
  }

  /** Tag renames, merges and deletes in this notebook's notes, with Undo (`TagChanges`). */
  changeTags(changes: readonly TagChange[]): Promise<TagChangeResult> {
    return this.tags.change(changes);
  }

  /**
   * Edit Options… (PEN-267): renamed options' new text and deleted options gone in every note of
   * this notebook whose `name` holds them. Resolves with the notes changed.
   */
  changeOptions(
    name: string,
    renames: Readonly<Record<string, string>>,
    deleted: ReadonlySet<string>,
  ): Promise<string[]> {
    return changeOptions(
      {
        localStore: () => this.localStore(),
        refreshLocal: () => this.refreshLocal(),
        listed: () => this.entries,
        openNotes: () =>
          [...this.open]
            .filter((note) => note.isLoaded)
            .map((note) => ({ id: note.id, doc: note.replica.doc })),
        openDoc: (id) =>
          [...this.open].find((note) => note.id === id && note.isLoaded)?.replica.doc ?? null,
        isReserved: (id) => isReserved(id),
      },
      name,
      renames,
      deleted,
    );
  }

  /**
   * Rename… on the Properties page (PEN-377): `from` renamed `to` in every note of this notebook
   * that has it and every base that names it. Resolves with what changed.
   */
  renameProperty(from: string, to: string): Promise<PropertyRenamed> {
    return renamePropertyEverywhere(this.propertyHost(), from, to);
  }

  /** Delete… on the Properties page (PEN-377): `name` gone from every note that has it. */
  deleteProperty(name: string): Promise<PropertyDeleted> {
    return deletePropertyEverywhere(this.propertyHost(), name);
  }

  private propertyHost() {
    return {
      localStore: () => this.localStore(),
      refreshLocal: () => this.refreshLocal(),
      listed: () => this.entries,
      openDoc: (id: string) =>
        [...this.open].find((note) => note.id === id && note.isLoaded)?.replica.doc ?? null,
      isReserved: (id: string) => isReserved(id),
    };
  }

  /** Resolves once no tag rename is running (tests). */
  async whenRenamed(): Promise<void> {
    await this.tags.idle();
  }

  /** @internal */
  noteClosed(note: OpenNote, written: Promise<void>, snapshot: ReplicaSnapshot | null): void {
    this.open.delete(note);
    if (this.editedAt.has(note.id)) this.flushEdited();
    if (snapshot) this.trackWrite(note.id, written, snapshot);
    // Once the closing write lands, the stored record is current: drop the live override.
    void written
      .then(() => this.refreshLocal())
      .then(() => {
        if ([...this.open].some((other) => other.id === note.id)) return;
        if (this.live.delete(note.id)) this.changed();
      });
    this.syncChanged();
  }

  /** @internal Recomputes the source's sync state. */
  syncChanged(): void {
    const next = this.computeSync();
    const current = this.sync;
    if (
      current.phase === next.phase &&
      current.pending === next.pending &&
      current.detail === next.detail &&
      (current.reason ?? null) === (next.reason ?? null)
    ) {
      return;
    }
    this.sync = next;
    for (const listener of this.syncListeners) listener();
  }

  /** @internal Storage hooks for NoteStore.open (blocked upgrades, newer versions). */
  storeHooks(): StoreHooks {
    return {
      onBlocked: () => {
        this.storageProblem = 'Close other Penmoss windows to finish updating';
        this.syncChanged();
      },
      onVersionChange: async () => {
        await Promise.allSettled([
          ...[...this.open].map((note) => note.flush()),
          ...[...this.watched].map((keeper) => keeper.flush()),
        ]);
        this.storageProblem = 'Penmoss was updated in another window: reload this one';
        this.syncChanged();
      },
    };
  }

  private computeSync(): AppSyncState {
    if (this.storageProblem) {
      return { phase: 'stopped', pending: 0, detail: this.storageProblem, reason: 'storage' };
    }
    // What the engine says (A860), and the changes it has not pushed yet.
    const local = this.backend.state();
    const pending = [...local.pending].filter((id) => !isReserved(id)).length;
    if (local.phase === 'stopped') {
      return { phase: 'stopped', pending, detail: local.detail, reason: 'git' };
    }
    const phase = local.phase === 'synced' && pending > 0 ? 'syncing' : local.phase;
    return { phase, pending, detail: local.detail };
  }

  /**
   * Remembers a write of `snapshot` until it (and every earlier write of the note) has landed;
   * until then the note opens from `snapshot`. A write that fails keeps its snapshot (writes
   * retry until they land).
   */
  private trackWrite(id: string, write: Promise<void>, snapshot: ReplicaSnapshot): void {
    const all = Promise.all([this.writes.get(id), write]).then(() => undefined);
    this.writes.set(id, all);
    this.inMemory.set(id, snapshot);
    void all.then(
      () => {
        if (this.writes.get(id) !== all) return;
        this.writes.delete(id);
        this.inMemory.delete(id);
        // Stored: what the page kept of the snapshot as it hid needs no merging in.
        this.opened?.forgetUnload?.(id, SNAPSHOT_SOURCE);
      },
      () => undefined,
    );
  }

  private localStore(): Promise<LocalNotes> {
    this.store ??= this.openStore(this.storeHooks()).then((store) => {
      this.opened = store;
      return store;
    });
    return this.store;
  }

  private changed(): void {
    const entries = mergeNotes(this.local.values(), this.live);
    this.entries = entries.filter((entry) => !this.deleted.has(entry.id) && !isReserved(entry.id));
    this.notify();
    this.syncChanged();
  }

  private notify(): void {
    for (const listener of this.listeners) listener();
  }
}
