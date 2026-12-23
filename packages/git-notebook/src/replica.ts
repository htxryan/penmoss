/**
 * What a device holds of one git notebook (T50, A820): the merged WorkspaceDoc and note docs (as
 * the app's IndexedDB holds them, in the CLI's files), plus the engine's bookkeeping. Every local
 * change, by whatever route, marks its note as changed here, through the docs' update events: the
 * engine needs no list of edits, only the docs and these marks (A821).
 */
import { bestEffort } from '@penmoss/core/best-effort';
import * as Y from '@y/y';
import type { NotebookInfo } from './layout';
import type { WriterRecord } from './writer';
import { sessionEditsKey, type AgentSession, type SessionEdits } from './sessions';
import { hasPending, isEmptyUpdate } from '@penmoss/model/yjs14';
import {
  applyKeepingId,
  ENGINE_ORIGIN,
  GIT_ORIGIN,
  hasPendingStructs,
  newDoc,
  LOCAL_STORE_ORIGIN,
} from './yjs';
import {
  clientsOf,
  matchingSummary,
  storedSummary,
  summarise,
  type NoteSummary,
  type StoredSummary,
} from './summaries';

/** The engine's bookkeeping, saved with the docs. */
export interface NotebookMeta {
  /** `notebook.json` as last seen at head, or as this device will create it. */
  readonly info: NotebookInfo | null;
  /** This profile's writer (A821); null before its first sync. */
  readonly writer: WriterRecord | null;
  /** The head of the last sync that landed or found nothing to commit. */
  readonly lastHead: string | null;
  /** Notes changed here since the last sync that landed, with when (epoch ms). */
  readonly dirty: Readonly<Record<string, number>>;
  /** The WorkspaceDoc changed here since the last sync that landed. */
  readonly workspaceDirty: boolean;
  /** The Yjs client ids this writer used (its actor file, A829). */
  readonly ownClients: readonly number[];
  /**
   * The Yjs client id this writer's last process wrote with (A821). Never reused: each process
   * takes a new one that no doc here holds and `ownClients` does not list, since a profile rolled
   * back to older files may otherwise repeat clocks the branch already has.
   */
  readonly clientId: number | null;
  /**
   * The client id this writer's name claims are written under (A823), kept like `clientId`: a
   * claims fork is made from the workspace after head is applied, so its clock always continues.
   */
  readonly claimsClientId: number | null;
  /** Files at head this writer could not read (unreadable or too large): path → why. */
  readonly skipped: Readonly<Record<string, string>>;
  /**
   * A counter per note, raised on every change from anywhere: the local `baseVersion`. Kept as of
   * the last save; `NotebookReplica.rev` gives the current one (A1791).
   */
  readonly revs: Readonly<Record<string, number>>;
  /** Frontmatter ids of rendered files by git blob id ('' for none), so a sync reads each once. */
  readonly mdIds: Readonly<Record<string, string>>;
  /**
   * What the repository changed here that the client has not confirmed it showed
   * (`takeGitChanges`, `confirmGitChanges`): saved with the docs, so a window that closes or
   * crashes between a fetch and showing it leaves it to the next engine. Null: nothing.
   */
  readonly undelivered: GitChanges | null;
  /**
   * Copies withheld from the push (A886): brought back after a store was cleared, their original
   * deleted for good on another device before they first reached the branch. Kept on this device
   * only, by copy id: never pushed until the person confirms Keep and sync. `update` is the copy's
   * whole doc (base64) where nothing else keeps it; Android's Room keeps it there instead.
   */
  readonly withheld: Readonly<Record<string, WithheldCopy>>;
  /** Withheld copies the person confirmed keeping and syncing: pushed, until on the branch. */
  readonly keptCopies: readonly string[];
  /**
   * The name Rename gave the notebook on this device, until a sync lands it in `notebook.json`
   * (Ryan's review of PR #192). `info.name` is already this name. Null: none.
   */
  readonly pendingName: string | null;
  /**
   * The agent sessions whose edits are not committed yet (PEN-152), by `sessionEditsKey`: a commit
   * names them in `Penmoss-Session` trailers. Pruned to what is still dirty after each sync.
   */
  readonly sessions: Readonly<Record<string, SessionEdits>>;
}

/** How many changes a replica's saved state has not pushed yet: its notes, and the WorkspaceDoc. */
export function pendingCount(state: {
  readonly dirty: Readonly<Record<string, unknown>>;
  readonly workspaceDirty: boolean;
}): number {
  return Object.keys(state.dirty).length + (state.workspaceDirty ? 1 : 0);
}

/** A copy withheld from the push (A886), as this device keeps it. */
export interface WithheldCopy {
  /** The original's id: deleted for good on another device. */
  readonly origin: string;
  readonly title: string;
  /** Where it was filed when it was withheld, for Keep and sync. */
  readonly folderId: string | null;
  /** When (epoch ms). */
  readonly at: number;
  /** Its whole doc (base64), when this device keeps it with the engine's store. */
  readonly update?: string;
}

export const EMPTY_META: NotebookMeta = {
  info: null,
  writer: null,
  lastHead: null,
  dirty: {},
  workspaceDirty: false,
  ownClients: [],
  clientId: null,
  claimsClientId: null,
  skipped: {},
  revs: {},
  mdIds: {},
  undelivered: null,
  withheld: {},
  keptCopies: [],
  pendingName: null,
  sessions: {},
};

/** A whole saved notebook. */
export interface NotebookSnapshot {
  readonly workspace: Uint8Array | null;
  /** The WorkspaceDoc's updates since `workspace`, oldest first (`NotebookStorage.keepsLater`). */
  readonly workspaceLater?: readonly Uint8Array[];
  readonly notes: ReadonlyMap<string, Uint8Array>;
  readonly meta: NotebookMeta;
  /**
   * Each note's summary as stored beside its doc (`summaries.ts`), unchecked: a storage may keep
   * none, and one that does not match its doc is not used.
   */
  readonly summaries?: ReadonlyMap<string, unknown>;
}

/** What changed since the last save: docs to write (null: delete) and the bookkeeping. */
export interface NotebookChange {
  /** The whole WorkspaceDoc, in place of what is stored and what came later. */
  readonly workspace: Uint8Array | null;
  /** Or only its updates since the last save, to keep after the others. */
  readonly workspaceLater?: readonly Uint8Array[];
  readonly notes: ReadonlyMap<string, Uint8Array | null>;
  readonly meta: NotebookMeta;
  /**
   * Every note's change counter, in place of `meta.revs`, for a storage that `keepsLater`: the
   * replica's own, to read before anything is waited for. A copy for each save took 0.02 s at
   * 50,000 notes.
   */
  readonly revs?: ReadonlyMap<string, number>;
  /** Summaries to keep beside the docs (null: delete). A storage may keep none. */
  readonly summaries?: ReadonlyMap<string, StoredSummary | null>;
}

/** What the repository changed on a device, for its views (`takeGitChanges`). */
export interface GitChanges {
  /** Notes other writers changed. */
  readonly changed: readonly string[];
  /** The WorkspaceDoc changed (tree, names, Trash, purges). */
  readonly workspaceChanged: boolean;
  /** Notes dropped because someone deleted them for good. */
  readonly purged: readonly string[];
}

/** Where a device keeps a notebook (the CLI's files, the app's IndexedDB, memory in tests). */
export interface NotebookStorage {
  /**
   * It keeps `workspaceLater` beside the whole WorkspaceDoc and gives both back. One change in a
   * notebook of 50,000 notes is a few hundred bytes of a document that takes 0.2 s to encode.
   */
  readonly keepsLater?: boolean;
  load(): Promise<NotebookSnapshot | null>;
  save(change: NotebookChange): Promise<void>;
  /** An attachment's bytes (`<sha256>.<ext>`), when this device has them. */
  readAttachment(file: string): Promise<Uint8Array | null>;
  writeAttachment(file: string, bytes: Uint8Array): Promise<void>;
}

/** Updates of a small WorkspaceDoc are kept up to this many bytes before it is stored whole. */
const LATER_BYTES = 64 * 1024;

export class MemoryStorage implements NotebookStorage {
  snapshot: NotebookSnapshot | null = null;
  readonly attachments = new Map<string, Uint8Array>();
  saves = 0;

  load(): Promise<NotebookSnapshot | null> {
    return Promise.resolve(this.snapshot);
  }

  save(change: NotebookChange): Promise<void> {
    this.saves++;
    const notes = new Map(this.snapshot?.notes ?? []);
    for (const [id, bytes] of change.notes) {
      if (bytes === null) notes.delete(id);
      else notes.set(id, bytes);
    }
    const summaries = new Map(this.snapshot?.summaries ?? []);
    for (const [id, summary] of change.summaries ?? []) {
      if (summary === null) summaries.delete(id);
      else summaries.set(id, summary);
    }
    this.snapshot = {
      workspace: change.workspace ?? this.snapshot?.workspace ?? null,
      notes,
      meta: change.meta,
      summaries,
    };
    return Promise.resolve();
  }

  readAttachment(file: string): Promise<Uint8Array | null> {
    return Promise.resolve(this.attachments.get(file) ?? null);
  }

  writeAttachment(file: string, bytes: Uint8Array): Promise<void> {
    this.attachments.set(file, bytes);
    return Promise.resolve();
  }

  /** A copy of everything, as a copied profile carries it (no writer secret: that is elsewhere). */
  copy(): MemoryStorage {
    const out = new MemoryStorage();
    out.snapshot = this.snapshot && {
      workspace: this.snapshot.workspace,
      notes: new Map(this.snapshot.notes),
      meta: { ...this.snapshot.meta },
      summaries: new Map(this.snapshot.summaries ?? []),
    };
    for (const [file, bytes] of this.attachments) out.attachments.set(file, bytes);
    return out;
  }
}

/** How many decoded docs a replica keeps through a save: more go back to their bytes (`letGo`). */
const KEEP_DECODED = 200;

/**
 * The docs of one notebook in memory, with the marks the engine reads. A note's doc is decoded
 * from its stored bytes only when something reads or changes it (A1792): until then the replica
 * holds the bytes, and what a sync reads of every note comes from its summary (`summary`). A
 * decoded note takes about twenty times its bytes, so once saved it goes back to them.
 */
export class NotebookReplica {
  readonly workspace: Y.Doc;
  /** The notes' docs decoded and not let go of. */
  private readonly docs = new Map<string, Y.Doc>();
  /** The notes not decoded: their docs as stored. */
  private readonly stored = new Map<string, Uint8Array>();
  /** The summaries stored beside the docs not decoded yet, unchecked. */
  private readonly storedSummaries = new Map<string, unknown>();
  /** Each note's summary as read or checked, until its doc changes. */
  private readonly summaries = new Map<string, NoteSummary>();
  /** The client ids of notes not decoded yet, from their checked stored summaries. */
  private readonly storedClients = new Map<string, readonly number[]>();
  /**
   * Docs let go of (`letGo`), while something else may still hold them: the same doc is given
   * again then, so a note never has two, and a change made to one is not lost.
   */
  private readonly released = new Map<string, WeakRef<Y.Doc>>();
  private decodes = 0;
  /**
   * Decoded docs unchanged since they were loaded or last saved, with their bytes: a summary of
   * one that had none stored is saved beside those bytes (`summariesUnsaved`), and the doc can go
   * back to them (`letGo`).
   */
  private readonly loaded = new Map<string, Uint8Array>();
  /** Notes unchanged since loaded whose summary is to be stored at the next save. */
  private readonly summariesUnsaved = new Set<string>();
  private meta: NotebookMeta;
  /**
   * Each note's change counter (`rev`), changed in place: a copy of every note's counter on each
   * update cost a millisecond a keystroke at 10,000 notes. Into `meta.revs` at each save (A1791).
   */
  private readonly revs: Map<string, number>;
  /**
   * The notes changed here since their last sync, and when (`state.dirty`), changed in place: an
   * import or a run of creates marks thousands, and a copy of them all on every update made that
   * quadratic. `state` copies them out when they changed since it last did (A1791).
   */
  private readonly dirtyMarks: Map<string, number>;
  private dirtyStale = false;
  /** Docs to write at the next save (null: removed). */
  private readonly unsaved = new Map<string, Y.Doc | null>();
  private workspaceUnsaved = false;
  /** The WorkspaceDoc's updates since the last save. */
  private workspaceNews: Uint8Array[] = [];
  /** Bytes stored of the whole WorkspaceDoc; null when what is stored must be written whole. */
  private wholeStored: number | null = null;
  /** Bytes stored, and to store, of its updates since. */
  private laterStored = 0;
  private workspaceUpdates = 0;
  private notesUpdates = 0;
  private metaUnsaved = false;
  /**
   * Notes the repository changed here that the client has not taken yet (`takeGitChanges`). Kept
   * across syncs: a fetch applies them before a push that may fail, and they must still reach
   * the client's views then.
   */
  readonly fromGit = new Set<string>();
  private workspaceFromGit = false;
  /** Notes a sync dropped (someone deleted them for good) that the client has not taken yet. */
  private readonly droppedByGit = new Set<string>();
  /** Taken but not yet confirmed shown (`confirmDelivery` only): given again until confirmed. */
  private readonly delivering = {
    changed: new Set<string>(),
    workspace: false,
    purged: new Set<string>(),
  };
  private readonly listeners = new Set<(ids: ReadonlySet<string>) => void>();

  private currentClientID: number;

  constructor(
    snapshot: NotebookSnapshot | null,
    /** The writer's Yjs client id for every doc (A821). */
    clientID: number,
    private readonly clock: () => number,
    /**
     * The client confirms what it showed (`confirmGitChanges`), as the Mac's engine host does
     * once its store holds it; otherwise taking a change is showing it (the CLI reads the docs).
     */
    private readonly confirmDelivery = false,
  ) {
    this.currentClientID = clientID;
    this.meta = { ...EMPTY_META, ...snapshot?.meta, clientId: clientID };
    this.revs = new Map(Object.entries(this.meta.revs));
    this.dirtyMarks = new Map(Object.entries(this.meta.dirty));
    this.metaUnsaved = snapshot?.meta.clientId !== clientID;
    this.workspace = newDoc(clientID);
    // The saved docs hold this writer's own content under its id: loaded without Yjs re-iding them.
    if (snapshot?.workspace) applyKeepingId(this.workspace, snapshot.workspace, GIT_ORIGIN);
    for (const update of snapshot?.workspaceLater ?? []) {
      applyKeepingId(this.workspace, update, GIT_ORIGIN);
      this.laterStored += update.byteLength;
    }
    this.wholeStored = snapshot?.workspace?.byteLength ?? null;
    this.watch(this.workspace, null);
    for (const [id, bytes] of snapshot?.notes ?? []) this.stored.set(id, bytes);
    for (const [id, summary] of snapshot?.summaries ?? []) {
      if (this.stored.has(id)) this.storedSummaries.set(id, summary);
    }
    // What a previous engine fetched and no client confirmed showing: given again.
    const undelivered = this.meta.undelivered;
    for (const id of undelivered?.changed ?? []) this.fromGit.add(id);
    for (const id of undelivered?.purged ?? []) this.droppedByGit.add(id);
    if (undelivered?.workspaceChanged) this.workspaceFromGit = true;
  }

  /** Raised on every change to the WorkspaceDoc, deletes too: what a build checks (A1791). */
  get workspaceVersion(): number {
    return this.workspaceUpdates;
  }

  /** Raised whenever a note changes, comes or goes: what a build checks (A1791). */
  get notesVersion(): number {
    return this.notesUpdates;
  }

  get state(): NotebookMeta {
    if (this.dirtyStale) {
      this.meta = { ...this.meta, dirty: Object.fromEntries(this.dirtyMarks) };
      this.dirtyStale = false;
    }
    return this.meta;
  }

  get clientID(): number {
    return this.currentClientID;
  }

  /**
   * Every client id the docs hold content of (whoever wrote it): a doc not decoded yet gives its
   * stored summary's, or, with none that matches, the ids its stored bytes hold.
   */
  usedClientIds(): Set<number> {
    const out = new Set<number>();
    for (const doc of [this.workspace, ...this.docs.values()]) {
      for (const id of Y.decodeStateVector(Y.encodeStateVector(doc)).keys()) out.add(id);
    }
    for (const [id, bytes] of this.stored) {
      const clients = this.checkedSummary(id)?.clients ?? clientsOf(bytes);
      for (const each of clients) out.add(each);
    }
    return out;
  }

  /**
   * Writes with another client id from now on (A821): a copied profile, or a clash with another
   * writer's id. `id` must hold no content in any doc yet.
   */
  setClientId(id: number): void {
    this.currentClientID = id;
    this.workspace.clientID = id;
    for (const doc of this.docs.values()) doc.clientID = id;
    for (const ref of this.released.values()) {
      const doc = ref.deref();
      if (doc) doc.clientID = id;
    }
    this.update({ clientId: id });
  }

  update(patch: Partial<NotebookMeta>): void {
    this.meta = { ...this.meta, ...patch };
    if (patch.dirty) {
      this.dirtyMarks.clear();
      for (const [id, at] of Object.entries(patch.dirty)) this.dirtyMarks.set(id, at);
      this.dirtyStale = false;
    }
    this.metaUnsaved = true;
  }

  noteIds(): string[] {
    return [...this.docs.keys(), ...this.stored.keys()].sort();
  }

  /** Whether this device holds the note, without decoding it. */
  has(id: string): boolean {
    return this.docs.has(id) || this.stored.has(id);
  }

  /** The note's doc, decoded from its stored bytes the first time it is asked for. */
  note(id: string): Y.Doc | undefined {
    return this.docs.get(id) ?? this.takeBack(id) ?? this.decode(id);
  }

  /**
   * Reads a note without keeping it decoded: `read` gets a doc of its own when this replica has
   * none, thrown away after it. For what reads every note (a list, the word index): 50,000 decoded
   * notes took 2 GB, more than a phone's page may have. `read` changes nothing and keeps nothing
   * of the doc.
   */
  read<T>(id: string, read: (doc: Y.Doc) => T): T | undefined {
    const open = this.docs.get(id);
    if (open) return read(open);
    const bytes = this.stored.get(id);
    if (!bytes) return undefined;
    const doc = this.decoded(bytes);
    try {
      return read(doc);
    } finally {
      doc.destroy();
    }
  }

  private decoded(bytes: Uint8Array): Y.Doc {
    this.decodes++;
    const doc = newDoc(this.currentClientID);
    // The saved docs hold this writer's own content under its id: loaded without Yjs re-iding them.
    applyKeepingId(doc, bytes, GIT_ORIGIN);
    return doc;
  }

  /** How many times a note was decoded from its stored bytes. */
  get decodedCount(): number {
    return this.decodes;
  }

  /** How many notes are held decoded: the rest are their stored bytes. */
  get heldCount(): number {
    return this.docs.size;
  }

  /**
   * What a sync reads of the note without its doc: from its doc when decoded, from its stored
   * summary when that matches its stored bytes, else from its doc, decoded for it now (and stored
   * at the next save).
   */
  summary(id: string): NoteSummary | undefined {
    const known = this.summaries.get(id) ?? this.checkedSummary(id);
    if (known) return known;
    const read = this.read(id, summarise);
    if (!read) return undefined;
    this.summaries.set(id, read);
    if (this.stored.has(id)) this.summariesUnsaved.add(id);
    return read;
  }

  /**
   * A note not decoded yet: its stored summary, checked against its stored bytes once. Null when
   * there is none that matches them (and for a decoded note).
   */
  private checkedSummary(id: string): (NoteSummary & { clients: readonly number[] }) | null {
    const bytes = this.stored.get(id);
    if (!bytes) return null;
    const clients = this.storedClients.get(id);
    const known = this.summaries.get(id);
    if (known && clients) return { ...known, clients };
    if (!this.storedSummaries.has(id)) return null;
    const stored = matchingSummary(this.storedSummaries.get(id), bytes);
    this.storedSummaries.delete(id);
    if (!stored) return null;
    this.summaries.set(id, stored);
    this.storedClients.set(id, stored.clients);
    return stored;
  }

  /**
   * Whether Yjs holds content of the note back (A1148): a doc not decoded yet is decoded only when
   * its summary says it did when it was stored.
   */
  hasPending(id: string): boolean {
    const doc = this.docs.get(id);
    if (doc) return hasPendingStructs(doc);
    if (!this.summary(id)?.pending) return false;
    const decoded = this.note(id);
    return decoded ? hasPendingStructs(decoded) : false;
  }

  /** Decodes a stored note's doc (A1792); undefined when this device has none. */
  private decode(id: string): Y.Doc | undefined {
    const bytes = this.stored.get(id);
    if (!bytes) return undefined;
    const doc = this.decoded(bytes);
    this.hold(id, doc);
    // A summary checked against these bytes is the doc's; with none stored, the next save keeps
    // one beside them.
    const stored = this.storedSummaries.get(id);
    this.storedSummaries.delete(id);
    if (!this.summaries.has(id)) {
      const matching = stored === undefined ? null : matchingSummary(stored, bytes);
      if (matching) {
        this.summaries.set(id, matching);
      } else {
        this.summariesUnsaved.add(id);
      }
    }
    this.watch(doc, id);
    return doc;
  }

  /** Keeps `doc` as the note's, with the bytes it was, until it changes. */
  private hold(id: string, doc: Y.Doc): void {
    const bytes = this.stored.get(id);
    if (bytes) this.loaded.set(id, bytes);
    this.stored.delete(id);
    this.storedClients.delete(id);
    this.released.delete(id);
    this.docs.set(id, doc);
  }

  /** The doc this replica let go of, while something else still holds it. */
  private takeBack(id: string): Y.Doc | undefined {
    const doc = this.released.get(id)?.deref();
    if (doc) this.hold(id, doc);
    else this.released.delete(id);
    return doc;
  }

  /**
   * Puts saved notes back to their bytes, oldest first, down to the last few used. One changed
   * since, or with content or deletions Yjs holds back (which no update tells of), stays.
   */
  private letGo(): void {
    let spare = this.docs.size - KEEP_DECODED;
    if (spare <= 0) return;
    for (const [id, doc] of this.docs) {
      if (spare <= 0) return;
      const bytes = this.loaded.get(id);
      const summary = this.summaries.get(id);
      if (!bytes || !summary || this.summariesUnsaved.has(id) || hasPending(doc)) continue;
      this.docs.delete(id);
      this.loaded.delete(id);
      this.stored.set(id, bytes);
      this.summaries.set(id, { ...summary, pending: false });
      this.released.set(id, new WeakRef(doc));
      spare--;
    }
  }

  /** The doc of a note, made empty when this device has none yet. */
  ensureNote(id: string): Y.Doc {
    let doc = this.note(id);
    if (!doc) {
      doc = newDoc(this.currentClientID);
      this.docs.set(id, doc);
      this.watch(doc, id);
      this.unsaved.set(id, doc);
      this.notesUpdates++;
    }
    return doc;
  }

  /**
   * Takes in changes made to a note (or, for `null`, the WorkspaceDoc) outside this replica: the
   * Mac app's windows edit their own copies of the docs and store them, and the engine reads them
   * from the store (A851). What the replica lacks is applied as a local change, so it is marked
   * changed here and its authors' client ids become this writer's (A829). True when anything was
   * new. A note purged here is never taken back in (the caller checks, A828).
   */
  adopt(id: string | null, update: Uint8Array): boolean {
    const doc = id === null ? this.workspace : this.ensureNote(id);
    let changed = false;
    const off = (bytes: Uint8Array) => {
      if (!isEmptyUpdate(bytes)) changed = true;
    };
    doc.on('update', off);
    try {
      applyKeepingId(doc, update, LOCAL_STORE_ORIGIN);
    } finally {
      doc.off('update', off);
    }
    return changed;
  }

  /** Forgets a note (Delete for good, A828): its doc, its marks, its file. */
  dropNote(id: string): void {
    if (!this.has(id)) return;
    (this.docs.get(id) ?? this.released.get(id)?.deref())?.destroy();
    this.docs.delete(id);
    this.released.delete(id);
    this.forgetStored(id);
    this.notesUpdates++;
    this.unsaved.set(id, null);
    this.revs.delete(id);
    if (this.dirtyMarks.delete(id)) this.dirtyStale = true;
    this.metaUnsaved = true;
  }

  /**
   * The next sync looks at this note though nothing in it changed: a file it shows has only just
   * reached this device's store (a large one that waited for Wi-Fi), and the branch lacks it.
   */
  markDirty(id: string): void {
    if (!this.has(id)) return;
    this.touch(id);
    this.metaUnsaved = true;
  }

  private touch(id: string): void {
    this.dirtyMarks.set(id, Math.max(this.clock(), (this.dirtyMarks.get(id) ?? 0) + 1));
    this.dirtyStale = true;
  }

  /** The note's local `baseVersion` (A821): its change counter on this device. */
  rev(id: string): number {
    return this.revs.get(id) ?? 1;
  }

  /** Called with the ids of notes that changed (from anywhere) since the last call. */
  onChange(listener: (ids: ReadonlySet<string>) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /** What the replica keeps of a note besides its doc and marks. */
  private forgetStored(id: string): void {
    this.stored.delete(id);
    this.storedSummaries.delete(id);
    this.storedClients.delete(id);
    this.summaries.delete(id);
    this.loaded.delete(id);
    this.summariesUnsaved.delete(id);
  }

  /** A sync dropped this note: someone deleted it for good (A828). */
  dropNoteFromGit(id: string): void {
    if (!this.has(id)) return;
    this.dropNote(id);
    this.fromGit.delete(id);
    this.droppedByGit.add(id);
  }

  /** The WorkspaceDoc changed in a way the client must be shown, as if from the repository. */
  showWorkspace(): void {
    this.workspaceFromGit = true;
  }

  get workspaceChangedByGit(): boolean {
    return this.workspaceFromGit;
  }

  /**
   * What the repository changed here that the client has not shown yet, whether or not the sync
   * that applied it went on to push (a failed push still fetched and applied). Without
   * `confirmDelivery` it is forgotten now; with it, it is given again until `confirmGitChanges`.
   */
  takeGitChanges(): GitChanges {
    const d = this.delivering;
    const changed = [...new Set([...d.changed, ...this.fromGit])]
      .filter((id) => this.has(id))
      .sort();
    const purged = [...new Set([...d.purged, ...this.droppedByGit])]
      .filter((id) => !this.has(id))
      .sort();
    const workspaceChanged = d.workspace || this.workspaceFromGit;
    this.fromGit.clear();
    this.droppedByGit.clear();
    this.workspaceFromGit = false;
    d.changed.clear();
    d.purged.clear();
    d.workspace = false;
    if (this.confirmDelivery) {
      for (const id of changed) d.changed.add(id);
      for (const id of purged) d.purged.add(id);
      d.workspace = workspaceChanged;
    }
    return { changed, workspaceChanged, purged };
  }

  /** The client showed these (its store holds them): not given again, here or after a restart. */
  confirmGitChanges(shown: GitChanges): void {
    const d = this.delivering;
    for (const id of shown.changed) d.changed.delete(id);
    for (const id of shown.purged) d.purged.delete(id);
    if (shown.workspaceChanged) d.workspace = false;
  }

  /** What no client has confirmed showing: pending and taken alike. */
  private undelivered(): GitChanges | null {
    const d = this.delivering;
    const changed = [...new Set([...d.changed, ...this.fromGit])].sort();
    const purged = [...new Set([...d.purged, ...this.droppedByGit])].sort();
    const workspaceChanged = d.workspace || this.workspaceFromGit;
    return changed.length === 0 && purged.length === 0 && !workspaceChanged
      ? null
      : { changed, workspaceChanged, purged };
  }

  /**
   * After a sync landed (or had nothing to commit) on `head`: the marks made up to `upTo` are
   * done. Marks made since (an edit during the push) stay for the next sync.
   */
  synced(head: string | null, upTo: ReadonlyMap<string, number>, workspaceAt: boolean): void {
    for (const [id, at] of upTo) if (this.dirtyMarks.get(id) === at) this.dirtyMarks.delete(id);
    const dirty = Object.fromEntries(this.dirtyMarks);
    const workspaceDirty = workspaceAt ? false : this.meta.workspaceDirty;
    // A session's edits that landed are named by the commit now: only what is still dirty stays.
    const sessions: Record<string, SessionEdits> = {};
    for (const [key, edits] of Object.entries(this.meta.sessions ?? {})) {
      const notes = Object.fromEntries(
        Object.entries(edits.notes).filter(([id]) => dirty[id] !== undefined),
      );
      const workspace = edits.workspace && workspaceDirty;
      if (Object.keys(notes).length > 0 || workspace) {
        sessions[key] = { ...edits, notes, workspace };
      }
    }
    this.update({ lastHead: head, dirty, workspaceDirty, sessions });
  }

  /** An agent session changed these notes, or the workspace (PEN-152): its next commit says so. */
  recordSession(session: AgentSession, noteIds: readonly string[], workspace: boolean): void {
    const key = sessionEditsKey(session);
    const before = this.meta.sessions?.[key];
    const now = this.clock();
    const notes: Record<string, number> = { ...before?.notes };
    for (const id of noteIds) notes[id] = now;
    this.update({
      sessions: {
        ...this.meta.sessions,
        [key]: {
          client: session.client,
          session: session.session,
          own: session.own,
          notes,
          workspace: (before?.workspace ?? false) || workspace,
        },
      },
    });
  }

  /** The save under way, if any: it never rejects. */
  private saving: Promise<void> | null = null;

  /**
   * Writes what changed since the last save, one save at a time, so an older one never lands over
   * a newer one. What a refused save (a full disk) did not write is written by the next.
   */
  async save(storage: NotebookStorage): Promise<void> {
    while (this.saving) await this.saving;
    const run = this.write(storage);
    const settled = bestEffort(run).then(() => {
      if (this.saving === settled) this.saving = null;
    });
    this.saving = settled;
    await run;
  }

  private async write(storage: NotebookStorage): Promise<void> {
    const undelivered = this.undelivered();
    if (JSON.stringify(undelivered) !== JSON.stringify(this.meta.undelivered)) {
      this.update({ undelivered });
    }
    if (
      !this.workspaceUnsaved &&
      this.unsaved.size === 0 &&
      !this.metaUnsaved &&
      this.summariesUnsaved.size === 0
    ) {
      return;
    }
    const notes = new Map<string, Uint8Array | null>();
    const summaries = new Map<string, StoredSummary | null>();
    for (const [id, doc] of this.unsaved) {
      if (!doc) {
        notes.set(id, null);
        summaries.set(id, null);
        continue;
      }
      const bytes = Y.encodeStateAsUpdate(doc);
      notes.set(id, bytes);
      this.loaded.set(id, bytes);
      summaries.set(id, storedSummary(this.summaryToStore(id, doc), bytes));
    }
    // Docs stored without a summary that matched: one now, beside the bytes they came from.
    for (const id of this.summariesUnsaved) {
      if (summaries.has(id)) continue;
      const doc = this.docs.get(id);
      const bytes = doc ? this.loaded.get(id) : this.stored.get(id);
      const summary = doc ? this.summaryToStore(id, doc) : this.summaries.get(id);
      if (bytes && summary) summaries.set(id, storedSummary(summary, bytes));
    }
    const workspace = this.workspaceUnsaved
      ? this.workspaceToSave(storage)
      : ({ workspace: null } as const);
    const unsaved = [...this.unsaved];
    const summariesUnsaved = [...this.summariesUnsaved];
    this.unsaved.clear();
    this.summariesUnsaved.clear();
    this.workspaceUnsaved = false;
    this.metaUnsaved = false;
    const own = storage.keepsLater === true;
    this.meta = { ...this.state, revs: own ? {} : Object.fromEntries(this.revs) };
    try {
      await storage.save({
        ...workspace,
        notes,
        meta: this.meta,
        summaries,
        ...(own ? { revs: this.revs } : {}),
      });
    } catch (error) {
      // An update that isn't stored would leave the ones after it without what they build on.
      this.wholeStored = null;
      if (workspace.workspace || workspace.workspaceLater) this.workspaceUnsaved = true;
      // The next save writes what this one didn't, and what changed meanwhile as it is by then.
      for (const [id, doc] of unsaved) if (!this.unsaved.has(id)) this.unsaved.set(id, doc);
      for (const id of summariesUnsaved) if (this.has(id)) this.summariesUnsaved.add(id);
      this.metaUnsaved = true;
      throw error;
    }
    this.letGo();
  }

  /**
   * The WorkspaceDoc to store: its updates since the last save where the storage keeps them, or
   * all of it once those are many, or when they may not be all it holds (content Yjs holds back
   * raises no update).
   */
  private workspaceToSave(
    storage: NotebookStorage,
  ): Pick<NotebookChange, 'workspace' | 'workspaceLater'> {
    const news = this.workspaceNews;
    this.workspaceNews = [];
    this.laterStored += news.reduce((total, update) => total + update.byteLength, 0);
    if (
      storage.keepsLater &&
      this.wholeStored !== null &&
      this.laterStored <= Math.max(LATER_BYTES, this.wholeStored / 8) &&
      !hasPendingStructs(this.workspace)
    ) {
      return { workspace: null, workspaceLater: news };
    }
    const whole = Y.encodeStateAsUpdate(this.workspace);
    this.wholeStored = whole.byteLength;
    this.laterStored = 0;
    return { workspace: whole };
  }

  /**
   * A decoded doc's summary to store: whether Yjs holds content back is read now, as content held
   * back changes no doc and raises no update to say so.
   */
  private summaryToStore(id: string, doc: Y.Doc): NoteSummary {
    return { ...(this.summary(id) ?? summarise(doc)), pending: hasPendingStructs(doc) };
  }

  destroy(): void {
    for (const doc of this.docs.values()) doc.destroy();
    this.workspace.destroy();
  }

  private watch(doc: Y.Doc, id: string | null): void {
    doc.on('update', (update: Uint8Array, origin: unknown) => {
      if (isEmptyUpdate(update)) return;
      const local = origin !== GIT_ORIGIN && origin !== ENGINE_ORIGIN;
      // Whoever wrote what did not come from the repository is this writer (A829): the replica's
      // own id, or a window's that the engine adopts from the store (A851).
      const authors = origin === GIT_ORIGIN ? [] : structClients(update, doc.clientID);
      if (id === null) {
        this.workspaceUpdates++;
        this.workspaceUnsaved = true;
        this.workspaceNews.push(update);
        if (origin === GIT_ORIGIN) this.workspaceFromGit = true;
        if (local) {
          this.update({
            workspaceDirty: true,
            ownClients: withIds(this.meta.ownClients, authors),
          });
        } else if (authors.some((each) => !this.meta.ownClients.includes(each))) {
          this.update({ ownClients: withIds(this.meta.ownClients, authors) });
        }
        return;
      }
      // Changed by whoever still held it after this replica let go of it.
      if (this.released.get(id)?.deref() === doc) this.hold(id, doc);
      this.unsaved.set(id, doc);
      this.summaries.delete(id);
      this.loaded.delete(id);
      this.summariesUnsaved.delete(id);
      this.notesUpdates++;
      this.revs.set(id, this.rev(id) + 1);
      this.metaUnsaved = true;
      if (origin === GIT_ORIGIN) this.fromGit.add(id);
      if (local) {
        this.touch(id);
        const ownClients = withIds(this.meta.ownClients, authors);
        if (ownClients !== this.meta.ownClients) this.update({ ownClients });
      } else if (authors.some((each) => !this.meta.ownClients.includes(each))) {
        this.update({ ownClients: withIds(this.meta.ownClients, authors) });
      }
      for (const listener of this.listeners) listener(new Set([id]));
    });
  }
}

function withIds(ids: readonly number[], add: readonly number[]): readonly number[] {
  const missing = add.filter((id) => !ids.includes(id));
  return missing.length === 0 ? ids : [...new Set([...ids, ...missing])].sort((a, b) => a - b);
}

/**
 * The client ids that wrote content in `update` (its structs; a delete names others' content,
 * not its own). `fallback` when it cannot be read.
 */
function structClients(update: Uint8Array, fallback: number): number[] {
  try {
    return [...Y.decodeStateVector(Y.encodeStateVectorFromUpdate(update)).keys()];
  } catch {
    return [fallback];
  }
}
