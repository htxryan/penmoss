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
import type { KeyMigrationPlan } from '@penmoss/core/keys';
import type { FolderRecord } from '@penmoss/core/workspace';
import type { DocJson, KeyRef, NoteLink } from '@penmoss/core/links';
import type { ExtractedTask } from '@penmoss/core/tasks';
import {
  Attachments,
  createEmitter,
  type NoteText,
  ReplicaKeeper,
  type ReplicaSnapshot,
} from '../store';
import type { NoteMeta, NoteRecord } from '@penmoss/model/record';
import type { BaseDefinition, BaseNote } from '@penmoss/core/bases';
import type { NoteKind } from '@penmoss/model/note';
import { periodicNoteId, periodicSalt, type PeriodKind } from '@penmoss/core/periodic';
import { type TagChange } from '@penmoss/model/tags';
import { bodyJson } from '@penmoss/model/yjs14';
import type { NoteListEntry } from './list';
import {
  changeOptions,
  deletePropertyEverywhere,
  type PropertyDeleted,
  type PropertyRenamed,
  renamePropertyEverywhere,
} from '../properties';
import { TagChanges } from './tag-journal';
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
import { type BodyCaret, NoteFocus } from './focus-request';
import { NoteKeys } from './keys';
import { LinksIndex, type MentionText } from './links-index';
import { NoteListCache } from './list-state';
import { NoteWriteTracker } from './write-tracker';
import { SyncStateTracker } from './sync-state';
import {
  bodyJsonFromUpdate,
  buildNewNoteRecord,
  buildPeriodicRecord,
  type NewItem,
} from './create-record';
import { bestEffort } from '@penmoss/core/best-effort';

export type { NewItem };

export class Notes {
  /** Images in notes (T10): stored here, shown from local bytes. */
  readonly attachments: Attachments;
  /** Whether the browser agreed not to evict local storage (null until asked). */
  persisted: boolean | null = null;
  private readonly openStore: (hooks: StoreHooks) => Promise<LocalNotes>;
  private readonly registry: NoteRegistry | undefined;
  private readonly online: () => boolean;
  private readonly persistStorage: () => Promise<boolean>;
  private readonly listState = new NoteListCache(() => this.syncChanged());
  private readonly writeTracker = new NoteWriteTracker();
  private readonly focus = new NoteFocus();
  private readonly keys: NoteKeys;
  private readonly linksIndex: LinksIndex;
  /** Tag renames, merges and deletes, one batch at a time (T18). */
  private readonly tags: TagChanges;
  /** Other keepers flushed with the notes, e.g. the workspace's. */
  private readonly watched = new Set<ReplicaKeeper>();
  private store: Promise<LocalNotes> | null = null;
  /** The store once open, for the page-hide write (A626). */
  private opened: LocalNotes | null = null;
  private readonly open = new Set<OpenNote>();
  private readonly pulledListeners = createEmitter<readonly string[]>();
  /** Notes shown in embeds (T13), opened live while any embed shows them. */
  private readonly embedded = new Map<string, EmbeddedNote>();
  /** Follows notes for embeds (embed-watcher.ts). */
  private readonly embeds = new EmbedWatcher((id) => this.openNote(id), this.embedded);
  /** Deleting to Trash, restoring and deleting for good (T21, trash.ts). */
  private readonly bin = new Trash({
    localStore: () => this.localStore(),
    refreshLocal: () => this.refreshLocal(),
    listed: () => this.listState.local.values(),
    registry: () => this.registry,
    backend: () => this.backend,
    deleted: () => this.listState.deleted,
    openLoaded: (id) => [...this.open].find((note) => note.id === id && note.isLoaded),
    settled: (id) => this.settled(id),
    changed: () => this.listState.changed(),
  });
  private readonly syncTracker: SyncStateTracker;
  private stopped: (() => void) | null = null;
  /** The git notebook's sync (A860). */
  private readonly backend: LocalSyncBackend;
  /** The salt of this source's derived ids (A820). */
  readonly periodicSalt: string;
  private readonly isPurged: (id: string) => boolean;
  /** Whether bare keys link (the Note Keys plugin, PEN-389). */
  private readonly bareKeys: () => boolean;
  /** Whether this window reads the list of notes (`NotesOptions.listed`). */
  private readonly listed: boolean;

  constructor(options: NotesOptions) {
    this.backend = options.backend;
    this.bareKeys = options.bareKeys ?? (() => true);
    this.listed = options.listed ?? true;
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
    this.tags = new TagChanges(this.propertyHost());
    this.syncTracker = new SyncStateTracker(this.backend, async () => {
      await Promise.allSettled([
        ...[...this.open].map((note) => note.flush()),
        ...[...this.watched].map((keeper) => keeper.flush()),
      ]);
    });
    this.keys = new NoteKeys({
      local: () => this.listState.local,
      live: () => this.listState.live,
      entries: () => this.listState.entries,
      entry: (id) => this.listState.entry(id),
      isPurged: (id) => this.isPurged(id),
      clearLive: (id) => {
        this.listState.live.delete(id);
      },
      openLoaded: (id) =>
        [...this.open].find((note) => note.id === id && !note.isClosed && note.isLoaded),
      localStore: () => this.localStore(),
      refreshLocal: () => this.refreshLocal(),
      registry: this.registry,
    });
    this.linksIndex = new LinksIndex({
      local: () => this.listState.local,
      live: () => this.listState.live,
      deleted: () => this.listState.deleted,
      bareKeys: () => this.bareKeys(),
      localStore: () => this.localStore(),
      changed: () => this.listState.changed(),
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
    // Opened all the same, so a capture need not wait for it.
    if (!this.listed) return this.localStore().then(() => undefined);
    return this.refreshLocal().then(() => {
      // A tag rename the last session did not finish (the window closed) completes now.
      void this.tags.resume();
    });
  }

  stop(): void {
    this.stopped?.();
    this.stopped = null;
    this.listState.stop();
  }

  /**
   * Writes every open note now, and waits for writes in flight (when the page is hidden, and
   * before the Mac app closes its window or quits, T29).
   */
  async saveAll(): Promise<void> {
    const writes = [
      ...[...this.open].map((note) => note.saveNow()),
      ...[...this.watched].map((keeper) => keeper.saveNow()),
      ...this.writeTracker.pending(),
    ];
    await Promise.all(writes.map((write) => bestEffort(write)));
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
    this.writeTracker.saveAllOnUnload(this.opened);
  }

  /**
   * Picks up what another writer stored (T30's capture window; T45's windows, A711; the engine,
   * A860): the note list, and the changes to notes open here. `ids` names the records written;
   * null reads everything.
   */
  async pullStored(ids: readonly string[] | null = null): Promise<void> {
    const wanted = ids ? new Set(ids) : null;
    if (ids) this.pulledListeners.emit(ids);
    // Open notes only: the page pulls the workspace itself.
    await Promise.all(
      [...this.open]
        .filter((note) => !wanted || wanted.has(note.id))
        .map((note) => note.keeper.pullStored().catch(() => false)),
    );
    const store = await this.localStore();
    if (!wanted || !store.getMeta || !this.listState.loaded) {
      await this.refreshLocal();
      return;
    }
    await this.listState.applyPulledMeta(wanted, store);
  }

  /**
   * Tells `listener` which records another writer stored (another window, or this notebook's
   * engine after a pull), as they are read in. AI Descriptions (PEN-161) describes them too.
   */
  onPulled(listener: (ids: readonly string[]) => void): () => void {
    return this.pulledListeners.subscribe(listener);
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
    return this.listState.loaded;
  }

  subscribe = (listener: () => void): (() => void) => this.listState.subscribe(listener);

  /** The list, newest first (a stable reference between changes). */
  list = (): NoteListEntry[] => this.listState.list();

  /** One note's list entry (a stable reference when unrelated notes change). */
  entry = (id: string): NoteListEntry | undefined => this.listState.entry(id);

  subscribeSync = (listener: () => void): (() => void) => this.syncTracker.subscribe(listener);

  /** The source's sync state (a stable reference between changes). */
  syncState = (): AppSyncState => this.syncTracker.state();

  async refreshLocal(): Promise<void> {
    if (!this.listed) return;
    const read = this.listState.beginLocalRead();
    const metas = await (await this.localStore()).listMeta();
    // Reads overlap (every stored write starts one) and a long list can take a while: one that
    // started earlier and ends later holds older records, and must not put them back.
    if (!this.listState.applyLocalRead(read, metas)) return;
    this.linksIndex.fillLinks();
  }

  /**
   * Reads back a record this window just stored, and those of the notes open here: an open note's
   * edits reach the list as its title, and its properties only through its record. Reading them
   * all for it held a notebook of 50,000 notes for over half a second each time a note was made
   * or closed.
   */
  private async refreshNote(id: string): Promise<void> {
    const store = await this.localStore();
    if (!store.getMeta || !this.listState.loaded) return this.refreshLocal();
    const ids = new Set([id, ...[...this.open].map((note) => note.id)]);
    await this.listState.applyPulledMeta(ids, store);
    this.linksIndex.fillLinks();
  }

  /**
   * Whether `id` is a note of this source: on this device (trashed included) or made here this
   * session. Null while the local list is still being read. Opening an id nobody has would make
   * a new, empty note under it, so a link to one shows "Note Not Found" instead.
   */
  knows = (id: string): boolean | null => this.listState.knows(id);

  /** What a known id is (PEN-27): a base opens as a base. Null when it isn't listed yet. */
  kindOf = (id: string): NoteKind | null => this.listState.kindOf(id);

  /** Whether a known id is in Trash: a link, a tab or Back can still open it. */
  inTrash = (id: string): boolean => this.listState.inTrash(id);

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
    const kind: NoteKind = options.item ? options.item.kind : options.base ? 'base' : 'note';
    const assignedKey = this.keys.assignForCreate({
      kind,
      ...(options.key !== undefined ? { key: options.key } : {}),
      ...(options.folderId !== undefined ? { folderId: options.folderId } : {}),
    });
    const record = buildNewNoteRecord({
      id,
      now,
      title,
      kind,
      assignedKey,
      ...(options.base ? { base: options.base } : {}),
      ...(options.item ? { item: options.item } : {}),
    });
    // A note created from a link (T16) keeps the focus where it is.
    if (options.focus !== false) this.focus.requestTitleFocus(id);
    this.listState.live.set(id, {
      title,
      ...(assignedKey ? { key: assignedKey } : {}),
      updatedAt: record.updatedAt,
      ...(kind !== 'note' ? { kind } : {}),
    });
    this.listState.changed();
    // Only if nothing is stored yet: a retry must not overwrite edits saved meanwhile.
    const written = untilStored(async () =>
      (await this.localStore()).update(id, (current) => (current ? null : record)),
    );
    this.writeTracker.track(id, written, record, () => this.opened);
    void written.then(() => this.refreshNote(id));
    return id;
  }

  /** Soft-deletes a note (A16): the flag syncs like any edit and lists hide it. */
  deleteNote = (id: string, options: { readonly folderId?: string | null } = {}): Promise<void> =>
    this.bin.deleteNote(id, options);

  /** Notes in Trash on this device, newest deletion first (T21), from the last list read. */
  localTrash = (metas?: Iterable<NoteMeta>): TrashEntry[] => this.bin.localTrash(metas);

  /** Trash (T21): this source's deleted notes, read from storage. */
  trash = (): Promise<TrashEntry[]> => this.bin.trash();

  /** Restores a note from Trash to its previous folder (T21) or `options.folderId`. */
  restoreFromTrash = (
    id: string,
    options: { readonly folderId?: string | null } = {},
  ): Promise<void> => this.bin.restoreFromTrash(id, options);

  /** Deletes a note in Trash for good (T21, A828). */
  purgeFromTrash = (id: string): Promise<void> => this.bin.purgeFromTrash(id);

  /** Resolves once this note's local writes in flight have finished. */
  settled = (id: string): Promise<void> => this.writeTracker.settled(id);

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
      bestEffort(() => {
        texts.push(note.replica.plainText());
      });
    }
    return texts;
  }

  /** Opens a note for editing; call `close()` when done. */
  openNote(id: string): OpenNote {
    const note = new OpenNote(id, this, this.localStore(), this.writeTracker.snapshotOf(id));
    // The same note open already in this window (another pane, an embed): kept as one (PEN-368).
    for (const other of this.open) {
      if (other.id === id && !other.isClosed) note.link(other);
    }
    this.open.add(note);
    this.syncChanged();
    return note;
  }

  /** Computes the next unused key for `prefix` given a counter `floor`. */
  nextKeyFor = (prefix: string, floor: number) => this.keys.nextKeyFor(prefix, floor);
  /** Whether a note here, in Trash or not, has this key. */
  hasKey = (key: string): boolean => this.keys.hasKey(key);
  /** Live duplicate key conflicts (`key -> conflicting live notes`). */
  keyConflicts = (): ReadonlyMap<string, readonly NoteListEntry[]> => this.keys.keyConflicts();
  /** Sets or clears a note's sequential key (open replica if loaded, else stored record). */
  setNoteKey = (id: string, key: string | null): Promise<string | null> =>
    this.keys.setNoteKey(id, key);
  /** Reassigns a note to the next unused key from its folder's (or current key's) counter. */
  reassignNoteKey = (id: string): Promise<string> => this.keys.reassignNoteKey(id);
  /** Preview or apply opt-in legacy `<PREFIX>-<n>: <title>` extraction for notes in a folder subtree. */
  migrateFolderKeys = (
    folderId: string,
    folders: ReadonlyMap<
      string,
      Pick<FolderRecord, 'id' | 'parentId' | 'keyPrefix' | 'keyFloor' | 'keyInherit'>
    >,
    noteIds: readonly string[],
    prefix: string | null,
    apply: boolean,
  ): Promise<KeyMigrationPlan> =>
    this.keys.migrateFolderKeys(folderId, folders, noteIds, prefix, apply);

  /** Each listed note's outgoing links, from this device's replica (T16). */
  localLinks = (): LocalLinks[] => this.linksIndex.localLinks();
  /** Every listed note as a base sees it (PEN-268). */
  baseNotes = (place: (id: string) => Pick<BaseNote, 'folderPath' | 'path'>): BaseNote[] =>
    this.linksIndex.baseNotes(place);
  /** Every local note's title and text, read from the store (unlinked mentions, T16). */
  localTexts = (): Promise<NoteText[]> => this.linksIndex.localTexts();
  /** The same from search, which holds them (A2053); null while it does not. */
  heldTexts = (): Promise<MentionText[]> | null => this.linksIndex.heldTexts();
  /** Search lends the texts it holds. */
  lendTexts = (texts: () => Promise<MentionText[]> | null): void =>
    this.linksIndex.lendTexts(texts);

  /**
   * A note's body as JSON (headings for `[[Title#`, T16; embeds, T13): from its open replica,
   * else from this device's copy. Null when there is none.
   */
  async body(id: string): Promise<DocJson | null> {
    const open = [...this.open].find((note) => note.id === id && note.isLoaded);
    if (open) return bodyJson(open.replica.doc);
    const snapshot = this.writeTracker.snapshotOf(id);
    const update = snapshot?.update ?? (await (await this.localStore()).get(id))?.update;
    return update ? bodyJsonFromUpdate(update) : null;
  }

  /**
   * A note's whole state now (T68: Duplicate, and copies to another notebook): its open
   * replica's, else this device's copy. Null when there is none.
   */
  async stateOf(id: string): Promise<Uint8Array | null> {
    const open = [...this.open].find((note) => note.id === id && note.isLoaded);
    if (open) return open.replica.encodeStateAsUpdate();
    const snapshot = this.writeTracker.snapshotOf(id);
    return snapshot?.update ?? (await (await this.localStore()).get(id))?.update ?? null;
  }

  /**
   * Stores a note made elsewhere as a new note of this notebook (T68: `copyNote`'s record), as
   * `create` stores an empty one: listed at once, written in the background (`settled`). The
   * caller files it in a folder.
   */
  addCopy(record: NoteRecord): string {
    const id = record.noteId;
    this.listState.live.set(id, {
      title: record.title ?? '',
      updatedAt: record.updatedAt,
      ...(record.key ? { key: record.key } : {}),
    });
    this.listState.changed();
    const written = untilStored(async () =>
      (await this.localStore()).update(id, (current) => (current ? null : record)),
    );
    this.writeTracker.track(id, written, record, () => this.opened);
    void written.then(() => this.refreshNote(id));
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
    if (this.listState.entry(id)) return id;
    const store = await this.localStore();
    const existing = await store.get(id);
    if (existing) {
      // Today's note in Trash comes back rather than opening deleted (T21).
      if (existing.deleted) await this.restoreFromTrash(id);
      else await this.refreshLocal();
      return id;
    }
    const record = await buildPeriodicRecord(id, kind, period, template, salt);
    await store.update(id, (current) => (current ? null : record));
    this.listState.deleted.delete(id);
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

  requestBodyFocus = (id: string, at: BodyCaret = null): void =>
    this.focus.requestBodyFocus(id, at);
  takeBodyFocus = (id: string): boolean => this.focus.takeBodyFocus(id);
  takeBodyCaret = (): BodyCaret => this.focus.takeBodyCaret();
  takeTitleFocus = (id: string): boolean => this.focus.takeTitleFocus(id);

  /** @internal Called by OpenNote on every change. */
  noteChanged = (id: string, title: string, key?: string | null): void =>
    this.listState.noteChanged(id, title, key);
  /** @internal Called by OpenNote a moment after changes, with the note's tags (T18). */
  noteTagsChanged = (id: string, tags: readonly string[]): void =>
    this.listState.noteTagsChanged(id, tags);
  /** @internal Called by OpenNote with its tags, links, bare key mentions and tasks. */
  noteLinksChanged = (
    id: string,
    links: readonly NoteLink[],
    keyRefs?: readonly KeyRef[],
    tasks?: readonly ExtractedTask[],
  ): void => this.listState.noteLinksChanged(id, links, keyRefs, tasks);

  /** Tag renames, merges and deletes in this notebook's notes, with Undo (`TagChanges`). */
  changeTags = (changes: readonly TagChange[]): Promise<TagChangeResult> =>
    this.tags.change(changes);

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
        ...this.propertyHost(),
        openNotes: () =>
          [...this.open]
            .filter((note) => note.isLoaded)
            .map((note) => ({ id: note.id, doc: note.replica.doc })),
      },
      name,
      renames,
      deleted,
    );
  }

  /** Rename… on the Properties page (PEN-377). */
  renameProperty(from: string, to: string): Promise<PropertyRenamed> {
    return renamePropertyEverywhere(this.propertyHost(), from, to);
  }

  /** Delete… on the Properties page (PEN-377). */
  deleteProperty(name: string): Promise<PropertyDeleted> {
    return deletePropertyEverywhere(this.propertyHost(), name);
  }

  private propertyHost() {
    return {
      localStore: () => this.localStore(),
      refreshLocal: () => this.refreshLocal(),
      listed: () => this.listState.entries,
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
    if (this.listState.hasPendingEdit(note.id)) this.listState.flushEdited();
    if (snapshot) this.writeTracker.track(note.id, written, snapshot, () => this.opened);
    // Once the closing write lands, the stored record is current: drop the live override.
    void written
      .then(() => this.refreshNote(note.id))
      .then(() => {
        if ([...this.open].some((other) => other.id === note.id)) return;
        if (this.listState.live.delete(note.id)) this.listState.changed();
      });
    this.syncChanged();
  }

  /** @internal Recomputes the source's sync state. */
  syncChanged(): void {
    this.syncTracker.changed();
  }

  /** @internal Storage hooks for NoteStore.open (blocked upgrades, newer versions). */
  storeHooks(): StoreHooks {
    return this.syncTracker.storeHooks();
  }

  private localStore(): Promise<LocalNotes> {
    this.store ??= this.openStore(this.storeHooks()).then((store) => {
      this.opened = store;
      return store;
    });
    return this.store;
  }
}
