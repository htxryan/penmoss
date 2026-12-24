/**
 * A git notebook's engine in the Mac app (T50 G3, G5; A822, A860, A862). One window per notebook
 * runs it (a Web Lock named after the notebook, `git-source.ts`); every window edits its own copies of the docs and stores them in the
 * notebook's notes store, as a server note's windows do. The engine:
 *
 * - takes in what the windows stored (A851: `adopt`, as a local change, so it is pushed) when a
 *   window says it stored something, and at its start everything stored since it last looked;
 * - syncs through the main process's git (`IpcGitTransport`): a push once edits settle, a pull
 *   on focus, on being shown again and on an interval (A1013: 12 s and 1 min by default), Sync
 *   now, and one short sync as the window closes (A825);
 * - writes what the repository changed into the store, so every window shows it.
 *
 * Its status is bounded (A859): a sync that runs out of time is stopped and counts as offline,
 * and every failure says when it tries again. Edits are never lost: they stay marked until a push
 * lands (A822).
 */
import { readThread } from '@penmoss/model/comments';
import { WORKSPACE_RECORD_KEY } from '@penmoss/model/workspace';
import { recordFromDoc } from '@penmoss/model/records';
import type { NoteRecord } from '@penmoss/model/record';
import {
  changedAtOf,
  GitNotebookEngine,
  isLocalRemote,
  isPurged,
  type GitChanges,
  type GitTransport,
  type SyncReport,
  type WriterSecrets,
} from '@penmoss/git-notebook';
import {
  describeFailure,
  EngineStorage,
  pendingOf,
  persistStorage,
  SyncScheduler,
  type FailureWords,
  type SyncReason,
} from '@penmoss/git-notebook/host';
import type { LocalNotes } from '../notes';
import { createEmitter } from '../store';
import { bestEffort } from '@penmoss/core/best-effort';

/** What Settings → Notebooks and the pill show of a notebook's sync (A860). */
export interface GitSyncStatus {
  readonly phase: 'starting' | 'syncing' | 'synced' | 'offline' | 'stopped';
  /** Why it is offline or stopped, in plain words (with what to do). */
  readonly detail: string | null;
  /** What the host said, as it said it (A824). */
  readonly hostMessage: string | null;
  /** The refusal's code (`auth`, `not_found`, `network`, …), when it failed. */
  readonly code: string | null;
  readonly lastSyncAt: number | null;
  /** When it tries again after a failure (epoch ms). */
  readonly nextRetryAt: number | null;
  /** Notes (and `workspace`) with changes not in a pushed commit yet. */
  readonly pending: readonly string[];
  /** Rendered files someone edited by hand that the last render overwrote (A823). */
  readonly handEdits: readonly string[];
  /** Files at the head this device could not read (path → why). */
  readonly skipped: Readonly<Record<string, string>>;
  readonly head: string | null;
  /** Whether this window runs the engine (the others show what it says). */
  readonly here: boolean;
  /**
   * The engine's store was found cleared at its last start (A886): its writer was gone though
   * main still held its secret. `kept`: the windows' copies were there and were taken in again;
   * `lost`: they were cleared too, so changes not pushed before could not be kept. Null otherwise.
   */
  readonly cleared?: 'kept' | 'lost' | null;
  /**
   * Notes whose copy in the windows' store could not be read when taken in (A886): left in the
   * store as they are, skipped, so the notebook still opens and syncs the rest.
   */
  readonly unreadable?: readonly string[];
  /** Whether the stores are kept under low storage (`navigator.storage.persist()`); null: unknown. */
  readonly storageKept?: boolean | null;
  /** The app is quitting and waits for this push (#170 F8): "Pushing…". */
  readonly closing?: boolean;
  /** How far the sync running now, or the last one, got (Ryan's R2-7): see `SyncReach`. */
  readonly reached?: SyncReach;
  /**
   * The last sync stopped and none has landed since: how far that one got (R2-7). Its retries
   * show as Sync Stopped until one gets further than that (`shownStatus`). Null otherwise.
   */
  readonly stoppedAt?: SyncReach | null;
}

/**
 * How far a sync got (Ryan's R2-7): nothing yet, its fetch answered, or its push landed. A retry
 * of a stopped sync is progress only once it gets further than the stopped one did.
 */
export type SyncReach = 'nothing' | 'fetch' | 'push';

const REACH: Readonly<Record<SyncReach, number>> = { nothing: 0, fetch: 1, push: 2 };

/** Whether `reached` is further than `than`. */
const further = (reached: SyncReach | undefined, than: SyncReach): boolean =>
  REACH[reached ?? 'nothing'] > REACH[than];

/**
 * A notebook's sync status as the app shows it (Ryan's R2-7): once a sync has stopped, its
 * retries stay Sync Stopped, saying why it stopped, until one lands or gets further than the
 * stopped one did (its fetch answered where that one's did not, or its push landed). Starting
 * a new attempt is not progress. The note's status bar and the sidebar's notebook row show this
 * (`GitStatusFeed.shown`, `useShownGitStatus`); what waits for a sync reads the status as it is.
 */
export function shownStatus(status: GitSyncStatus): GitSyncStatus {
  const stoppedAt = status.stoppedAt ?? null;
  if (status.phase !== 'syncing' || stoppedAt === null) return status;
  if (further(status.reached, stoppedAt)) return status;
  return { ...status, phase: 'stopped' };
}

/** This Mac's writer, as commits and History name it (A825). */
export const MAC_WRITER_LABEL = 'Penmoss for Mac';

export const STARTING: GitSyncStatus = {
  phase: 'starting',
  detail: null,
  hostMessage: null,
  code: null,
  lastSyncAt: null,
  nextRetryAt: null,
  pending: [],
  handEdits: [],
  skipped: {},
  head: null,
  here: false,
};

// The cadence's bounds (`SYNC_LIMIT_MS`, `CLOSING_SYNC_MS`, the retries, the online settle) are
// Android's too: `@penmoss/git-notebook/host`. As the window closes or the app quits, main waits
// `CLOSING_SYNC_MS`, and a little more, for the window.
/** Kept when a push could not finish before the app quit: the next start pushes first. */
const OWED_KEY = 'pushOwed';
/** After a Send to (A1065, A1072): the notebook is pulled this often… */
const REPLY_PULL_MS = 10_000;
/** …for this long, or until the thread's delivery is replied. */
const REPLY_WATCH_MS = 10 * 60_000;

/** How many records go into the store in one transaction: a window's own write waits for it. */
const WRITE_PART = 100;

export interface EngineHostOptions {
  readonly notebookId: string;
  readonly name: string;
  /** This Mac makes the notebook: the target held none when it was added. */
  readonly create: boolean;
  readonly host: string;
  /** `cancel` stops the git running now; it resolves once main has stopped it. */
  readonly transport: GitTransport & { cancel?(): void | Promise<void> };
  readonly secrets: WriterSecrets;
  readonly kv: ConstructorParameters<typeof EngineStorage>[0];
  /** The notebook's notes store (the windows' records). */
  readonly store: () => Promise<LocalNotes>;
  /** The repository changed these records: show them here (the store tells other windows). */
  readonly written: (ids: readonly string[]) => Promise<void>;
  readonly pushDelayS: number;
  readonly pullEveryMin: number;
  readonly label?: string;
  readonly now?: () => number;
  /** The longest one sync may take (default `SYNC_LIMIT_MS`; tests shorten it). */
  readonly syncLimitMs?: number;
  /** The longest a push may take as the app quits (default `CLOSING_SYNC_MS`; tests shorten it). */
  readonly closingSyncMs?: number;
  /** The remote as given: one on this Mac (file://, loopback) never waits for the network. */
  readonly remote?: string;
  /** How long the network must stay up before a sync chases it (default `ONLINE_SETTLE_MS`). */
  readonly onlineSettleMs?: number;
  readonly log?: (message: string, error?: unknown) => void;
  /**
   * After each sync that landed with no Rename left to write: the name `notebook.json` has
   * (another device's rename, or this Mac's landing), for main's list (Ryan's review of PR #192).
   */
  readonly onName?: (name: string) => void;
  /**
   * After a sync that moved the head: the notebook's plugin folders in `.penmoss/plugins/`, each
   * with its manifest's text (PEN-296 T2), for the plugin registry.
   */
  readonly onPlugins?: (sources: { folder: string; manifest: string | null }[]) => void;
}

/** A failure in the Mac's words (A824): where changes wait, and where its settings are. */
const MAC_FAILURE_WORDS: FailureWords = {
  kept: 'Changes stay on this device and go once it syncs.',
  signIn: 'Check git’s credentials for it, or use a personal access token in Settings → Notebooks',
  email: 'set it as this notebook’s commit email in Settings → Notebooks, or as git’s user.email',
};

/** A failure as Status shows it on the Mac (A824, A859). */
export const describeMacFailure = (error: unknown, host: string) =>
  describeFailure(error, host, MAC_FAILURE_WORDS);

/** A record that took longer than this to take in is followed by a turn for the page. */
const LONG_TAKE_MS = 30;

export class GitEngineHost {
  private engine: GitNotebookEngine | null = null;
  /** The head whose plugin folders were last read (PEN-296). */
  private pluginsHead: string | null = null;
  /** The read of `.penmoss/plugins/` after a sync, while it runs: closing waits for it. */
  private readingPlugins: Promise<void> | null = null;
  private storage: EngineStorage;
  private adopted = new Map<string, string>();
  /** Records that could not be taken in (A886), by id. */
  private readonly unreadable = new Set<string>();
  private current: GitSyncStatus = { ...STARTING, here: true };
  /** The options' transport, telling `reached` how far each sync gets (R2-7). */
  private readonly transport: GitTransport;
  private readonly statuses = createEmitter<GitSyncStatus>();
  private readonly scheduler: SyncScheduler<SyncReport>;
  private stopped = false;
  /** Records named by a window since the last adopt (null: read every record). */
  private named: Set<string> | null = new Set();
  /** Records this host is writing: the store's word of them is not a window's change. */
  private readonly writing = new Set<string>();
  /** `adopted` changed since it was stored. */
  private adoptedUnsaved = false;
  /** Records a sync in progress wrote that the window is not told of yet, and how many it was. */
  private untold: string[] = [];
  private told = 0;
  private adopting: Promise<void> | null = null;
  private readonly now: () => number;
  private readonly offs: Array<() => void> = [];
  /** Threads sent to an agent session (A1072): `noteId/threadId` → when the watch ends. */
  private readonly watched = new Map<
    string,
    { readonly noteId: string; readonly threadId: string; readonly until: number }
  >();
  private watchTimer: ReturnType<typeof setInterval> | null = null;
  /** A Rename on its way into the engine. */
  private renaming: string | null = null;

  constructor(private readonly options: EngineHostOptions) {
    this.transport = this.watch(options.transport);
    this.storage = new EngineStorage(options.kv);
    this.now = options.now ?? Date.now;
    this.scheduler = new SyncScheduler<SyncReport>({
      isReady: () => this.engine !== null,
      hasPending: () => this.engine !== null && pendingOf(this.engine).length > 0,
      isOfflinePhase: () => this.current.phase === 'offline',
      local: options.remote !== undefined && isLocalRemote(options.remote),
      pushDelayS: options.pushDelayS,
      pullEveryMin: options.pullEveryMin,
      canPullTick: () => typeof document === 'undefined' || !document.hidden,
      now: this.now,
      ...(options.syncLimitMs !== undefined ? { syncLimitMs: options.syncLimitMs } : {}),
      ...(options.closingSyncMs !== undefined ? { closingSyncMs: options.closingSyncMs } : {}),
      ...(options.onlineSettleMs !== undefined ? { onlineSettleMs: options.onlineSettleMs } : {}),
      beforeSync: () => this.adoptStored(),
      run: (signal) =>
        this.engine!.sync({
          signal,
          onProgress: () => this.scheduler.progress(),
          onApplied: () => this.showApplied(this.engine!),
        }),
      cancel: () => this.options.transport.cancel?.(),
      onStart: () => {
        // What the last failure said stays until this one lands; `stoppedAt` stays too (R2-7).
        this.set({ phase: 'syncing', reached: 'nothing' });
      },
      onDeliver: (report) => this.writeBack(this.engine!, report),
      onDeliverAfterFailure: () =>
        this.deliver(this.engine!).catch((failure: unknown) =>
          this.options.log?.('could not show what git changed', failure),
        ),
      onLanded: (report) => this.landed(report),
      onFailed: (error, nextRetryAt) => this.failed(error, nextRetryAt),
      onOffline: () => this.set(this.offlineStatus()),
      isExtraBusy: () => this.readingPlugins !== null,
      waitExtraIdle: async () => {
        await this.readingPlugins;
      },
      prepareClose: async () => {
        await this.adopting;
        this.named = null;
        await this.adoptStored();
      },
      onClosingChange: (closing) => this.set({ closing }),
      onClosePending: () => bestEffort(this.options.kv.write([[OWED_KEY, this.now()]])),
      trigger: (reason) => this.syncNow(reason),
    });
  }

  /** Settings changed Push after or Pull every: the running engine follows at once. */
  setCadence(pushDelayS: number, pullEveryMin: number): void {
    this.scheduler.setCadence(pushDelayS, pullEveryMin);
  }

  get status(): GitSyncStatus {
    return this.current;
  }

  /**
   * The transport as the engine uses it: as given, and noting each fetch that answered and each
   * push that landed in the sync running then (R2-7), so a retry shows when it gets somewhere.
   */
  private watch(transport: GitTransport): GitTransport {
    const step = async <T>(
      reach: SyncReach,
      call: () => Promise<T>,
      landed: (result: T) => boolean,
    ) => {
      const generation = this.scheduler.currentGeneration;
      const result = await call();
      if (landed(result)) this.progressed(reach, generation);
      return result;
    };
    const fetch = () =>
      step(
        'fetch',
        () => transport.fetch(),
        () => true,
      );
    const push = (commit: string) =>
      step(
        'push',
        () => transport.push(commit),
        (outcome) => outcome === 'pushed',
      );
    return new Proxy(transport, {
      get: (target, key): unknown => {
        if (key === 'fetch') return fetch;
        if (key === 'push') return push;
        const value: unknown = Reflect.get(target, key, target);
        return typeof value === 'function' ? (value as () => unknown).bind(target) : value;
      },
    });
  }

  /** The sync running got this far (R2-7); a late answer from an earlier one says nothing. */
  private progressed(reach: SyncReach, generation: number): void {
    if (generation !== this.scheduler.currentGeneration || this.current.phase !== 'syncing') return;
    if (further(reach, this.current.reached ?? 'nothing')) this.set({ reached: reach });
  }

  onStatus(listener: (status: GitSyncStatus) => void): () => void {
    return this.statuses.subscribe(listener);
  }

  private set(patch: Partial<GitSyncStatus>): void {
    const pending = this.engine ? pendingOf(this.engine) : this.current.pending;
    this.current = { ...this.current, pending, ...patch, here: true };
    this.statuses.emit(this.current);
  }

  /**
   * Opens the engine, takes in everything the windows stored since it last looked, and syncs.
   * Resolves once the engine is open (the first sync runs on its own).
   */
  async start(): Promise<void> {
    const engine = await GitNotebookEngine.open({
      transport: this.transport,
      storage: this.storage,
      secrets: this.options.secrets,
      writer: { kind: 'device', label: this.options.label ?? MAC_WRITER_LABEL },
      // What a sync fetched stays saved until the store holds it: a window that went mid-sync
      // leaves it to this one.
      confirmDelivery: true,
      ...(this.options.create
        ? { create: { id: this.options.notebookId, name: this.options.name } }
        : {}),
    });
    this.engine = engine;
    // Ask that the stores be kept under low storage, and say what was answered (A886).
    const storageKept = await persistStorage();
    // A store with no writer, though main holds this notebook's writer secret: it synced here
    // before, and its store was cleared since (A886). The windows' copies, if they are still
    // there, are taken in again below (A851); if not, what was not pushed is gone, and the
    // person is told so rather than nothing.
    const secret =
      engine.writer === null ? await this.options.secrets.get().catch(() => null) : null;
    const wasCleared = engine.writer === null && secret !== null;
    const windowsHeld = wasCleared
      ? (await (await this.options.store()).listMeta()).length > 0
      : false;
    this.adopted = await this.storage.adopted();
    this.named = null;
    await this.adoptStored();
    this.set({ storageKept, cleared: wasCleared ? (windowsHeld ? 'kept' : 'lost') : null });
    // What an engine before this one fetched and never got into the store.
    await this.deliver(engine).catch((failure: unknown) =>
      this.options.log?.('could not show what git changed', failure),
    );
    // Stored while that read ran: taken in now.
    const since = this.named as Set<string> | null;
    if (since === null || since.size > 0) this.changed([]);
    this.set({});
    if (typeof window !== 'undefined') {
      const onFocus = () => this.scheduler.pullIfStale();
      const target = window;
      target.addEventListener('focus', onFocus);
      this.offs.push(() => target.removeEventListener('focus', onFocus));
    }
    // Shown again (unhidden, or back from another Space) pulls as a focus does (A1013): the
    // interval skips its pulls while the window is hidden.
    if (typeof document !== 'undefined') {
      const doc = document;
      const onVisible = () => {
        if (!doc.hidden) this.scheduler.pullIfStale();
      };
      doc.addEventListener('visibilitychange', onVisible);
      this.offs.push(() => doc.removeEventListener('visibilitychange', onVisible));
    }
    // A push the last quit could not finish (#170 F8) goes first, and says so.
    if ((await bestEffort(this.options.kv.get(OWED_KEY))) !== undefined) {
      this.set({ detail: 'Pushing what was not pushed when Penmoss last quit.' });
    }
    this.scheduler.start();
  }

  /**
   * Rename (Ryan's review of PR #192): the engine writes `name` to `notebook.json` and pushes it
   * at once. Main keeps the name until a sync reports it landed, so a rename asked before the
   * engine opened, or lost with a window, is asked again.
   */
  rename(name: string): void {
    const engine = this.engine;
    if (this.stopped || !engine) return;
    if (engine.pendingName === name || this.renaming === name) return;
    if (engine.pendingName === null && engine.info?.name === name) {
      // Already the name at the branch: only main is behind.
      this.options.onName?.(name);
      return;
    }
    this.renaming = name;
    void engine
      .exclusive(async () => {
        engine.rename(name);
        await engine.save();
      })
      .then(
        () => void this.syncNow('push'),
        (error: unknown) => this.options.log?.('could not rename the notebook', error),
      )
      .finally(() => {
        if (this.renaming === name) this.renaming = null;
      });
  }

  /** Windows stored these records (null: maybe any): taken in, then pushed once they settle. */
  changed(ids: readonly string[] | null): void {
    // Before the engine is open there is nothing to take them into: `start` reads every record.
    if (this.stopped || !this.engine) return;
    const theirs = ids?.filter((id) => !this.writing.delete(id)) ?? null;
    if (ids && ids.length > 0 && theirs?.length === 0) return;
    if (theirs === null) this.named = null;
    else if (this.named) for (const id of theirs) this.named.add(id);
    let failed = false;
    this.adopting ??= Promise.resolve()
      .then(() => this.adoptStored())
      .catch((error: unknown) => {
        failed = true;
        this.options.log?.('could not take in stored changes', error);
        // Tried again by the next sync, which waits longer after each failure.
        this.scheduler.schedulePush();
      })
      .finally(() => {
        this.adopting = null;
        if (!failed && (this.named === null || this.named.size > 0)) this.changed([]);
      });
  }

  /**
   * A thread of `noteId` was sent to an agent session, or Ryan commented in one that is (A1061,
   * A1072): the note is taken in and pushed at once, skipping the push delay, and the notebook
   * is then pulled every REPLY_PULL_MS for REPLY_WATCH_MS, or until the thread's delivery is
   * replied, whichever is first; then only the usual pull runs. The window that wrote it stored
   * the note before asking.
   */
  agentSent(noteId: string, threadId: string): Promise<void> {
    if (this.stopped) return Promise.resolve();
    this.named?.add(noteId);
    this.watched.set(`${noteId}/${threadId}`, {
      noteId,
      threadId,
      until: this.now() + REPLY_WATCH_MS,
    });
    this.watchTimer ??= setInterval(() => this.watchTick(), REPLY_PULL_MS);
    return this.syncNow('push');
  }

  /** Puts or removes a plugin folder (PEN-296), pushed at once, then syncs to take it in. */
  async setPluginFolder(
    folder: string,
    files: ReadonlyMap<string, Uint8Array> | null,
  ): Promise<void> {
    const engine = this.engine;
    if (!engine || this.stopped)
      throw new Error('The notebook isn’t open here yet: try again in a moment.');
    await engine.setPluginFolder(folder, files);
    this.pluginsHead = null;
    await this.syncNow('now');
  }

  /** Every file of a plugin folder at the synced head, for its frames (PEN-296 T3). */
  pluginBundle(folder: string): Promise<Map<string, Uint8Array>> {
    const engine = this.engine;
    if (!engine || this.stopped) {
      return Promise.reject(new Error('The notebook isn’t open here yet: try again in a moment.'));
    }
    return engine.pluginBundle(folder);
  }

  /** The threads still watched for a reply (tests). */
  get watchedThreads(): readonly string[] {
    return [...this.watched.keys()];
  }

  /** Drops the watches that are over: replied, untargeted, gone or out of time. */
  private settleWatches(): void {
    const engine = this.engine;
    for (const [key, watch] of this.watched) {
      const doc = engine?.replica.note(watch.noteId) ?? null;
      const thread = doc ? readThread(doc, watch.threadId) : null;
      const over =
        this.now() >= watch.until ||
        (engine !== null &&
          (!thread ||
            !thread.target ||
            thread.status === 'resolved' ||
            thread.delivery?.state === 'replied'));
      if (over) this.watched.delete(key);
    }
    if (this.watched.size === 0 && this.watchTimer) {
      clearInterval(this.watchTimer);
      this.watchTimer = null;
    }
  }

  private watchTick(): void {
    this.settleWatches();
    // Hidden or not: the reply is what Ryan waits for, and the watch ends on its own (A1072).
    if (this.watched.size > 0) void this.syncNow('pull').then(() => this.settleWatches());
  }

  /**
   * Takes in everything the windows stored up to now, reading every record (a window's
   * announcement may not have come yet), before Remove counts what is unpushed.
   */
  async settleAll(): Promise<void> {
    await this.adopting;
    this.named = null;
    await this.adoptStored();
  }

  private offlineStatus(): Partial<GitSyncStatus> {
    return {
      phase: 'offline',
      stoppedAt: null,
      code: 'network',
      detail: `This Mac is offline. Changes stay on this device and go once it is back online.`,
      hostMessage: null,
      nextRetryAt: null,
    };
  }

  /** Takes in the records windows stored that the engine has not seen (A851). */
  private async adoptStored(): Promise<void> {
    const engine = this.engine;
    if (!engine) return;
    const store = await this.options.store();
    const named = this.named;
    this.named = new Set();
    try {
      await this.adoptNamed(engine, store, named);
    } catch (error) {
      // Not all taken in (the disk refused a write): the next look takes these too, not only
      // what is stored after it.
      if (named === null) this.named = null;
      else for (const id of named) (this.named as Set<string> | null)?.add(id);
      throw error;
    }
  }

  private async adoptNamed(
    engine: GitNotebookEngine,
    store: LocalNotes,
    named: ReadonlySet<string> | null,
  ): Promise<void> {
    const known = (record: NoteRecord) => this.adopted.get(record.noteId) === revOf(record);
    const ids = named ? [...named] : await store.idsUnknown(known);
    // The workspace first: it says which notes were deleted for good (`take`).
    if (ids.includes(WORKSPACE_RECORD_KEY)) ids.sort((a, b) => rank(a) - rank(b));
    let any = false;
    await engine.exclusive(async () => {
      for (const id of ids) {
        const record = await store.get(id);
        if (!record) continue;
        if (known(record)) continue;
        const started = performance.now();
        if (this.take(engine, record)) any = true;
        // A big notebook's workspace takes a while to take in, and as long again to save: the page
        // shows a frame and hears its keys in between.
        if (performance.now() - started > LONG_TAKE_MS) {
          await new Promise<void>((resolve) => setTimeout(resolve, 0));
        }
      }
      await engine.save();
      await this.saveAdopted();
    });
    this.set(
      any && this.scheduler.offlineNow() && !this.scheduler.isSyncing ? this.offlineStatus() : {},
    );
    if (any) this.scheduler.schedulePush();
  }

  /**
   * Takes in one record; true when it held anything new. One that cannot be read is logged,
   * left in the store and named (A886): it never stops the notebook opening or syncing the rest.
   * It is marked taken in only once it is, so it is tried again at the next look and after a
   * restart, and named again until then.
   */
  private take(engine: GitNotebookEngine, record: NoteRecord): boolean {
    const id = record.noteId;
    let changed: boolean;
    try {
      changed =
        id === WORKSPACE_RECORD_KEY
          ? engine.replica.adopt(null, record.update)
          : // A note deleted for good is never taken back in (A828).
            !isPurged(engine.replica.workspace, id) && engine.replica.adopt(id, record.update);
    } catch (error) {
      if (!this.unreadable.has(id)) {
        this.options.log?.('could not read a stored copy; it is left as it is', error);
        this.unreadable.add(id);
        this.set({ unreadable: [...this.unreadable] });
      }
      return false;
    }
    this.adopted.set(id, revOf(record));
    this.adoptedUnsaved = true;
    if (this.unreadable.delete(id)) this.set({ unreadable: [...this.unreadable] });
    return changed;
  }

  /**
   * Syncs now (Sync now, a push, a pull). One sync at a time; asked during one, another runs
   * after it. Never rejects: a failure is in `status`, and a retry is scheduled.
   */
  syncNow(reason: SyncReason = 'now'): Promise<void> {
    return this.scheduler.syncNow(reason);
  }

  /** A sync landed (or found nothing to commit). */
  private landed(report: SyncReport): void {
    const engine = this.engine;
    if (!engine) return;
    if (pendingOf(engine).length === 0) void bestEffort(this.options.kv.write([], [OWED_KEY]));
    this.set({
      phase: 'synced',
      stoppedAt: null,
      detail: null,
      hostMessage: null,
      code: null,
      lastSyncAt: this.now(),
      nextRetryAt: null,
      handEdits: report.handEdits,
      skipped: report.skipped,
      head: report.head,
    });
    const name = engine.info?.name;
    if (name && engine.pendingName === null) this.options.onName?.(name);
    if (this.options.onPlugins && report.head && report.head !== this.pluginsHead) {
      const head = report.head;
      // Its git read is part of the sync: closing waits for it (idle), as for the sync's own.
      const reading = engine
        .notebookPlugins()
        .then((sources) => {
          this.pluginsHead = head;
          if (!this.stopped) this.options.onPlugins?.(sources);
        })
        .catch((error: unknown) =>
          this.options.log?.('could not read the notebook’s plugins', error),
        )
        .finally(() => {
          if (this.readingPlugins === reading) this.readingPlugins = null;
        });
      this.readingPlugins = reading;
    }
  }

  /** What the repository changed that no report gave (a sync that failed after its fetch). */
  private async deliver(engine: GitNotebookEngine): Promise<void> {
    const changes = engine.takeGitChanges();
    if (changes.changed.length === 0 && !changes.workspaceChanged && changes.purged.length === 0) {
      await this.saveAdopted();
      await this.tellWritten();
      return;
    }
    await this.writeBack(engine, changes);
  }

  /** What the repository changed goes into the store, so every window shows it. */
  private async writeBack(engine: GitNotebookEngine, report: GitChanges): Promise<void> {
    const written = await this.writeChanged(engine, report, (id, current) => {
      // A window's change stored since the engine last looked is taken in first (synchronous),
      // so the record written holds it too and nothing is skipped.
      if (this.adopted.get(id) !== revOf(current)) this.take(engine, current);
      // A window's copy that could not be read stays as it is, never written over (A886).
      return !this.unreadable.has(id);
    });
    const store = await this.options.store();
    for (const id of report.purged) {
      await store.delete?.(id);
      this.adopted.delete(id);
      this.adoptedUnsaved = true;
      written.push(id);
    }
    await engine.exclusive(async () => {
      // The store holds it all now: not given again.
      engine.confirmGitChanges(report);
      await engine.save();
      await this.saveAdopted();
    });
    this.untold.push(...written);
    await this.tellWritten();
  }

  /**
   * During a sync that brings many notes (a first one): what it applied so far goes into the
   * store, so the notebook fills in as it comes rather than showing nothing until the end. The
   * engine has it saved already. A record a window changed meanwhile is left to `writeBack`,
   * which takes that change in; so is a note deleted for good.
   */
  private async showApplied(engine: GitNotebookEngine): Promise<void> {
    const changes = engine.takeGitChanges();
    const written = await this.writeChanged(
      engine,
      changes,
      (id, current) => this.adopted.get(id) === revOf(current),
    );
    engine.confirmGitChanges({
      changed: written.filter((id) => id !== WORKSPACE_RECORD_KEY),
      workspaceChanged: written.includes(WORKSPACE_RECORD_KEY),
      purged: [],
    });
    this.untold.push(...written);
    // The window reads its whole list again each time it is told: as many again as it was told of
    // before, so that costs the same however big the notebook is.
    if (this.untold.length >= this.told / 2) await this.tellWritten();
    this.scheduler.progress();
  }

  /** Writes these changes into the store; `may` says whether a record there may be written over. */
  private async writeChanged(
    engine: GitNotebookEngine,
    changes: GitChanges,
    may: (id: string, current: NoteRecord) => boolean,
  ): Promise<string[]> {
    const store = await this.options.store();
    const written: string[] = [];
    const record = (id: string, current: NoteRecord | undefined): NoteRecord | null => {
      if (current && !may(id, current)) return null;
      const doc = id === WORKSPACE_RECORD_KEY ? engine.replica.workspace : engine.replica.note(id);
      if (!doc) return null;
      return recordFromDoc(id, doc, {
        unsynced: current?.unsynced ?? false,
        updatedAt: editedAt(id, doc, current) ?? this.now(),
      });
    };
    const ids = [...changes.changed, ...(changes.workspaceChanged ? [WORKSPACE_RECORD_KEY] : [])];
    for (let from = 0; from < ids.length; from += WRITE_PART) {
      const part = ids.slice(from, from + WRITE_PART);
      for (const id of part) this.writing.add(id);
      try {
        for (const wrote of await updateMany(store, part, record)) {
          this.adopted.set(wrote.noteId, revOf(wrote));
          this.adoptedUnsaved = true;
          written.push(wrote.noteId);
        }
      } finally {
        for (const id of part) this.writing.delete(id);
      }
    }
    return written;
  }

  /** Stores what the engine has taken in, when that changed: one value for the whole notebook. */
  private async saveAdopted(): Promise<void> {
    if (!this.adoptedUnsaved) return;
    this.adoptedUnsaved = false;
    await this.storage.setAdopted(this.adopted);
  }

  /** Shows this window what was written to the store since it was last told. */
  private async tellWritten(): Promise<void> {
    const ids = this.untold;
    this.untold = [];
    this.told += ids.length;
    if (ids.length > 0) await this.options.written(ids);
  }

  private failed(error: unknown, nextRetryAt: number): void {
    const described = describeMacFailure(error, this.options.host);
    if (described.log) this.options.log?.('git sync failed', error);
    // A stop holds through its retries until one gets further (R2-7); offline is a newer word.
    const stoppedAt =
      described.status.phase === 'stopped' ? (this.current.reached ?? 'nothing') : null;
    this.set({ ...described.status, nextRetryAt, stoppedAt });
  }

  /**
   * As the window closes or the app quits: the push of what waits (A825, #170 F8), "Pushing…"
   * meanwhile. A push already running is given the time to finish; if it cannot, it is stopped
   * and kept as owed, so the next start pushes it first. Nothing is lost either way.
   */
  beforeClose(): Promise<void> {
    return this.scheduler.beforeClose(true);
  }

  /** Resolves once no sync runs (one asked during another included). */
  idle(): Promise<void> {
    return this.scheduler.settled();
  }

  stop(): void {
    this.stopped = true;
    this.scheduler.stop();
    for (const off of this.offs.splice(0)) off();
    if (this.watchTimer) clearInterval(this.watchTimer);
    this.watchTimer = null;
    this.watched.clear();
  }

  /** Test hook: the engine's own copy. */
  get engineForTests(): GitNotebookEngine | null {
    return this.engine;
  }
}

/** `LocalNotes.updateMany`, or one at a time in a store without it. */
async function updateMany(
  store: LocalNotes,
  ids: readonly string[],
  fn: (id: string, current: NoteRecord | undefined) => NoteRecord | null,
): Promise<NoteRecord[]> {
  if (store.updateMany) return store.updateMany(ids, fn);
  const written: NoteRecord[] = [];
  for (const id of ids) {
    const wrote = await store.update(id, (current) => fn(id, current));
    if (wrote) written.push(wrote);
  }
  return written;
}

/** A record's version as the engine remembers it (records from before `rev` by their time). */
const revOf = (record: NoteRecord) => record.rev ?? `t${record.updatedAt}`;

/**
 * When a note the repository brought was last edited (PEN-20): its writers' `changedAt` stamps
 * (A823), as the CLI's list reads them, never moved back past what this device stored. Not when
 * it arrived here: a new browser, or a Mac's first clone, would show every note edited now.
 * Null for the WorkspaceDoc and for a note no writer stamped yet.
 */
function editedAt(
  id: string,
  doc: Parameters<typeof changedAtOf>[0],
  current: NoteRecord | null | undefined,
): number | null {
  if (id === WORKSPACE_RECORD_KEY) return null;
  const at = Math.max(changedAtOf(doc), current?.updatedAt ?? 0);
  return at > 0 ? at : null;
}

const rank = (id: string) => (id === WORKSPACE_RECORD_KEY ? 0 : 1);
