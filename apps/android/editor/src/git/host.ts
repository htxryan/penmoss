/**
 * A git notebook's engine on Android (T50 G7, G8; A822, A825, A859, A872): the TypeScript engine
 * every client runs, in a WebView with no screen of its own, beside the editor's. The app's
 * Kotlin moves bytes (JGit, the Keystore) and keeps Room; this page merges, renders and answers
 * the notebook RPC table (`rpc/dispatch.ts`) that Room syncs with. Kotlin never reads Yjs (A11).
 *
 * As the Mac's `GitEngineHost`: a push once edits settle (N seconds, at most five delays after the
 * first), a pull on resume and every M minutes while the app is in front, Sync now, and one short
 * sync as the app leaves the screen; every sync bounded (90 s, then it is stopped for good and
 * counts as offline), failures retried from 30 s doubling to 10 min. The phone's background runs
 * (WorkManager, G8) call `sync` with their own limit.
 */
import {
  GitNotebookEngine,
  isLoopbackHost,
  NotebookOps,
  type CopyToWithhold,
  type SyncReport,
  type WriterSecrets,
} from '@penmoss/git-notebook';
import {
  describeFailure,
  EngineStorage,
  pendingOf,
  persistStorage,
  SyncScheduler,
  type EngineKv,
  type FailureWords,
  type SyncReason,
} from '@penmoss/git-notebook/host';
import { LocalNotebook } from '@penmoss/git-notebook/local';
import { readTagDescriptions, setTagDescription } from '@penmoss/model/workspace';
import type { BridgeTransport } from './bridge-transport';
import { NotebookDescriber, type AiPort } from './describer';
import { TagDescriber } from './tag-describer';
import {
  emptyState,
  RPC_STATE_KEY,
  type NotebookAnswer,
  type NotebookCall,
  type RpcHooks,
  type RpcState,
} from './rpc/context';
import { NotebookRpc } from './rpc/dispatch';
import type { RecoverAnswer } from './rpc/recovery';

/** What the app shows of a notebook's sync (Settings → Git notebooks, the status line). */
export interface GitSyncStatus {
  readonly phase: 'starting' | 'syncing' | 'synced' | 'offline' | 'stopped';
  readonly detail: string | null;
  readonly hostMessage: string | null;
  readonly code: string | null;
  /** When this sync began (epoch ms), while syncing: the app says "Waiting for …" after a while. */
  readonly since: number | null;
  readonly lastSyncAt: number | null;
  readonly nextRetryAt: number | null;
  /** Notes (and `workspace`) with changes not in a pushed commit yet. */
  readonly pending: readonly string[];
  readonly handEdits: readonly string[];
  readonly skipped: Readonly<Record<string, string>>;
  readonly head: string | null;
}

const STARTING: GitSyncStatus = {
  phase: 'starting',
  detail: null,
  hostMessage: null,
  code: null,
  since: null,
  lastSyncAt: null,
  nextRetryAt: null,
  pending: [],
  handEdits: [],
  skipped: {},
  head: null,
};

// The cadence and its bounds are the Mac's (`@penmoss/git-notebook/host`): a sync in front is
// stopped after `SYNC_LIMIT_MS`; as the app leaves the screen (A825), what waits is pushed, a
// push already running given `CLOSING_SYNC_MS` to finish, after which it is stopped and the
// app's background run pushes it soon. The app sends each notebook's own push and pull cadence.

/** A failure in the phone's words (A824): where changes wait, and where its settings are. */
const ANDROID_FAILURE_WORDS: FailureWords = {
  kept: 'Changes stay on this phone and go once it syncs.',
  signIn: 'Check the personal access token in Settings → Git notebooks',
  email: 'set it as this notebook’s commit email in Settings → Git notebooks',
};

/** A failure as the status says it on the phone (A824, A859). */
export const describeAndroidFailure = (error: unknown, host: string) =>
  describeFailure(error, host, ANDROID_FAILURE_WORDS);

export interface HostOptions {
  readonly notebookId: string;
  readonly name: string;
  /** This phone makes the notebook: the target held none when it was added. */
  readonly create: boolean;
  /** `github.com`, or `this phone` for a repository on the phone. */
  readonly host: string;
  /** The writer's label (`Penmoss for Android (Pixel 10 Pro)`). */
  readonly label: string;
  readonly pushDelayS: number;
  readonly pullEveryMin: number;
  /** The app is on screen: the pull timer runs (G8: in the background, WorkManager pulls). */
  readonly front: boolean;
  readonly transport: BridgeTransport;
  readonly secrets: WriterSecrets;
  readonly kv: EngineKv;
  /** The app's owner checks (A855, A877): Kotlin's own words, Kotlin's prompt. */
  readonly confirmPurge: (noteId: string) => Promise<void>;
  readonly confirmRestore: (noteId: string, version: number, revert: boolean) => Promise<void>;
  /** Told whenever the status changes, and when a sync brought changes the phone should pull. */
  readonly onStatus: (status: GitSyncStatus) => void;
  readonly onChanged: () => void;
  /**
   * The epochs Room holds notes of (A886): when any is not this store's, Room's exchanges of
   * those notes wait until the app has brought back what git lacks of them.
   */
  readonly roomEpochs?: readonly string[];
  /**
   * Copies withheld from the push (A886), handed to the app before they leave the notebook: Room
   * keeps them aside, with what is typed on them after, for the person to save, delete or keep
   * and sync. A throw fails the sync with nothing changed.
   */
  readonly withhold?: (copies: readonly CopyToWithhold[]) => Promise<void>;
  readonly now?: () => number;
  readonly syncLimitMs?: number;
  /** Tests shorten how long the network must stay up before a sync chases it. */
  readonly onlineSettleMs?: number;
  /** Tests shorten CLOSING_SYNC_MS. */
  readonly closingSyncMs?: number;
  /** Tests shorten WARM_DELAY_MS. */
  readonly warmDelayMs?: number;
  readonly log?: (message: string) => void;
  /** AI Descriptions (PEN-161): the app's settings and its call; none, nothing is described. */
  readonly ai?: AiPort;
}

/** How long the app has been in front before search is made ready: opening it comes first. */
const WARM_DELAY_MS = 2_000;

const nextTurn = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

export class AndroidGitHost {
  private engine: GitNotebookEngine | null = null;
  private rpc: NotebookRpc | null = null;
  private current: GitSyncStatus = STARTING;
  private readonly scheduler: SyncScheduler<SyncReport>;
  /** A sync landed since this page opened: git's notes and Delete for good marks are known (A886). */
  private fetched = false;
  private readonly now: () => number;
  private readonly offs: Array<() => void> = [];
  private notebook: LocalNotebook | null = null;
  private front: boolean;
  /** The store held no notebook when it opened: its first sync brings the notes. */
  private fresh = false;
  /** Search is ready: nothing the repository brought since is waiting to be indexed. */
  private warm = false;
  /** It was ready once since the page opened: said in the log once. */
  private warmed = false;
  private warming: ReturnType<typeof setTimeout> | null = null;
  private describer: NotebookDescriber | null = null;

  constructor(private readonly options: HostOptions) {
    this.now = options.now ?? Date.now;
    this.front = options.front;
    this.scheduler = new SyncScheduler<SyncReport>({
      isReady: () => this.engine !== null,
      hasPending: () => this.engine !== null && pendingOf(this.engine).length > 0,
      isOfflinePhase: () => this.current.phase === 'offline',
      local: options.host === 'this phone' || isLoopbackHost(options.host),
      pushDelayS: options.pushDelayS,
      pullEveryMin: options.pullEveryMin,
      pullEnabled: options.front,
      now: this.now,
      ...(options.syncLimitMs !== undefined ? { syncLimitMs: options.syncLimitMs } : {}),
      ...(options.closingSyncMs !== undefined ? { closingSyncMs: options.closingSyncMs } : {}),
      ...(options.onlineSettleMs !== undefined ? { onlineSettleMs: options.onlineSettleMs } : {}),
      run: (signal) =>
        this.engine!.sync({
          signal,
          onProgress: () => this.scheduler.progress(),
          // A first sync of a big notebook fills the lists in as it goes.
          onApplied: () => {
            this.options.onChanged();
            return Promise.resolve();
          },
        }),
      cancel: () => this.options.transport.cancel(),
      onStart: () => {
        this.set({ phase: 'syncing', since: this.now() });
      },
      onDeliver: (report) => this.delivered(report),
      onDeliverAfterFailure: () => this.delivered(this.engine!.takeGitChanges()),
      onLanded: (report) => this.landed(report),
      onFailed: (error, nextRetryAt) => this.failed(error, nextRetryAt),
      onOffline: () => this.set(this.offlineStatus()),
      trigger: (reason, limitMs) => this.syncNow(reason, limitMs),
    });
  }

  get status(): GitSyncStatus {
    return this.current;
  }

  get engineForTests(): GitNotebookEngine | null {
    return this.engine;
  }

  get rpcForTests(): NotebookRpc | null {
    return this.rpc;
  }

  private set(patch: Partial<GitSyncStatus>): void {
    const pending = this.engine ? pendingOf(this.engine) : this.current.pending;
    this.current = { ...this.current, pending, ...patch };
    this.options.onStatus(this.current);
  }

  /** Opens the engine and its RPC dispatcher, and starts syncing. Resolves once ready. */
  async start(): Promise<{ epoch: string; fresh: boolean; persisted: boolean | null }> {
    // Ask that the store be kept under low storage (A886); a WebView may not grant it, and the
    // app keeps what it asked and got.
    const persisted = await persistStorage();
    const storage = new EngineStorage(this.options.kv);
    const engine = await GitNotebookEngine.open({
      transport: this.options.transport,
      storage,
      secrets: this.options.secrets,
      writer: { kind: 'device', label: this.options.label },
      ...(this.options.create
        ? { create: { id: this.options.notebookId, name: this.options.name } }
        : {}),
      ...(this.options.log ? { log: this.options.log } : {}),
      ...(this.options.withhold ? { withhold: this.options.withhold } : {}),
    });
    this.engine = engine;
    const ops = new NotebookOps(engine, this.now);
    const notebook = new LocalNotebook(ops, this.now, () => this.syncNow('now'));
    this.notebook = notebook;
    const saved = (await this.options.kv.get(RPC_STATE_KEY)) as RpcState | undefined;
    // A store without the dispatcher's bookkeeping is a new one: a new epoch, so the phone's copies
    // are replaced from git, never merged into nothing (A1735).
    const fresh = !(saved && typeof saved.epoch === 'string');
    this.fresh = fresh;
    const state = saved && typeof saved.epoch === 'string' ? saved : emptyState();
    if (!saved) await this.options.kv.write([[RPC_STATE_KEY, state]]);
    const hooks: RpcHooks = {
      changed: async () => {
        await engine.save();
        // No network: Offline at once (#170 F9, #174 review), not after the next push fails.
        this.set(
          this.scheduler.offlineNow() && !this.scheduler.isSyncing ? this.offlineStatus() : {},
        );
        this.scheduler.schedulePush();
      },
      confirmPurge: this.options.confirmPurge,
      confirmRestore: this.options.confirmRestore,
      label: this.options.label,
      now: this.now,
      synced: () => this.fetched,
    };
    this.rpc = new NotebookRpc(engine, ops, notebook, hooks, state, (next) =>
      this.options.kv.write([[RPC_STATE_KEY, next]]),
    );
    // Before anything is answered, so Room's old copies are never replaced first (A886).
    this.rpc.holdOldCopies(this.options.roomEpochs ?? []);
    if (this.options.ai) {
      const describer = new NotebookDescriber(
        {
          note: (id) => engine.replica.note(id),
          get workspace() {
            return ops.workspace;
          },
          write: (change) =>
            engine.exclusive(async () => {
              change();
              await hooks.changed();
            }),
          name: this.options.name,
        },
        this.options.ai,
        this.now,
      );
      this.describer = describer;
      // A tag's AI description (A1677), asked for from the Tags screen.
      const tags = new TagDescriber(
        {
          promptNotes: () => notebook.tagPromptNotes(),
          descriptions: () => readTagDescriptions(ops.workspace),
          setDescription: (tag, text) =>
            engine.exclusive(async () => {
              setTagDescription(ops.workspace, tag, text);
              await hooks.changed();
            }),
          name: this.options.name,
        },
        this.options.ai,
        this.now,
      );
      this.rpc.useDescriber(describer, tags);
      // Every change, typed here or brought by a sync (its description's own write too, which
      // the text hash then skips).
      this.offs.push(engine.replica.onChange((ids) => describer.changed(ids)));
    }
    this.set({});
    this.scheduler.start();
    this.warmSoon();
    return { epoch: state.epoch, fresh, persisted };
  }

  /** One of the app's calls to the notebook (A1753, A1984). */
  async call(call: NotebookCall): Promise<NotebookAnswer> {
    const rpc = this.rpc;
    if (!rpc) return { ok: false, code: 'starting', message: 'The notebook is opening' };
    return rpc.call(call);
  }

  /**
   * A note Room held before this store was made afresh (A886): back as a copy if git lacks any
   * of it. Only once a sync has landed since the page opened: before, git's notes and its Delete
   * for good marks are not known here, so nothing is compared and Room keeps its copy (`later`).
   */
  async recover(input: {
    readonly noteId: string;
    readonly updates: readonly Uint8Array[];
    readonly folderId: string | null;
  }): Promise<RecoverAnswer> {
    const rpc = this.rpc;
    if (!rpc) throw new Error('The notebook is opening');
    if (!this.fetched) return { status: 'later' };
    return rpc.recover(input);
  }

  /** The app kept an old copy it could not bring back (A886): Room's exchange of it goes ahead. */
  releaseOldCopy(noteId: string): void {
    this.rpc?.releaseOldCopy(noteId);
  }

  /** No old copy waits any more (A886). */
  endOldCopies(): void {
    this.rpc?.endOldCopies();
  }

  /** What of an old copy can be read, for the person to save (A886). */
  oldCopyText(noteId: string, updates: readonly Uint8Array[]) {
    const rpc = this.rpc;
    if (!rpc) throw new Error('The notebook is opening');
    return rpc.oldCopyText(noteId, updates);
  }

  /** Keep and sync of a withheld copy (A886): the app asked the person first. */
  async keepCopy(input: {
    readonly noteId: string;
    readonly origin: string;
    readonly folderId: string | null;
    readonly updates: readonly Uint8Array[];
  }) {
    const rpc = this.rpc;
    if (!rpc) throw new Error('The notebook is opening');
    return rpc.keepCopy(input);
  }

  /** A withheld copy deleted for good on this phone (A886). */
  async forgetCopy(noteId: string): Promise<void> {
    const rpc = this.rpc;
    if (!rpc) throw new Error('The notebook is opening');
    await rpc.forgetCopy(noteId);
  }

  /** Keep note, or its Undo (A855): the app checked that the purge has not landed. */
  async keep(noteId: string, keep: boolean): Promise<void> {
    const rpc = this.rpc;
    if (!rpc) throw new Error('The notebook is opening');
    await rpc.keep(noteId, keep);
  }

  setCadence(pushDelayS: number, pullEveryMin: number): void {
    this.scheduler.setCadence(pushDelayS, pullEveryMin);
  }

  /** The app came to the front (a pull, at most every 30 s) or left it (the pull timer stops). */
  setFront(front: boolean): void {
    this.front = front;
    this.scheduler.setPullEnabled(front);
    if (front) this.warmSoon();
  }

  /**
   * Makes search ready while the app is in front (A2019): the notes are read and indexed in short
   * slices. Left to the first search, that took 8 to 10 s of a phone with 50,000 notes. After a
   * first sync, not during it. Leaving the app stops it, and coming back goes on from there.
   */
  private warmSoon(): void {
    if (this.warm || this.warming || !this.front || (this.fresh && !this.fetched)) return;
    this.warming = setTimeout(() => {
      const began = performance.now();
      this.warm = true;
      this.notebook!.warmSearch({
        pause: nextTurn,
        stopped: () => !this.front || this.warming === null,
      })
        .then((done) => {
          if (!done) this.warm = false;
          else if (!this.warmed) {
            this.warmed = true;
            this.options.log?.(`search ready in ${Math.round(performance.now() - began)} ms`);
          }
        })
        // The first search does the work itself, and says what is wrong.
        .catch((error: unknown) => this.options.log?.(`search not made ready: ${String(error)}`))
        .finally(() => {
          this.warming = null;
          this.warmSoon();
        });
    }, this.options.warmDelayMs ?? WARM_DELAY_MS);
  }

  /**
   * Syncs now. One at a time; asked during one, another runs after it. Never rejects: a failure
   * is in `status`, with when it tries again. `limitMs` bounds it (a background run's own).
   */
  syncNow(reason: SyncReason = 'now', limitMs?: number): Promise<void> {
    return this.scheduler.syncNow(reason, limitMs);
  }

  /** Waits for the sync running now and any asked for during it (a background run's end). */
  settled(): Promise<void> {
    return this.scheduler.settled();
  }

  /**
   * What the repository changed reaches the phone at its next pass: each note's clock is its
   * replica rev (saved with the replica), so telling the app is all there is to do.
   */
  private delivered(changes: {
    readonly changed: readonly string[];
    readonly workspaceChanged: boolean;
    readonly purged: readonly string[];
  }): void {
    if (changes.changed.length > 0) this.warm = false;
    if (changes.changed.length > 0 || changes.workspaceChanged || changes.purged.length > 0) {
      this.options.onChanged();
    }
  }

  private landed(report: SyncReport): void {
    if (!this.engine) return;
    this.fetched = true;
    this.set({
      phase: 'synced',
      detail: null,
      hostMessage: null,
      code: null,
      since: null,
      lastSyncAt: this.now(),
      nextRetryAt: null,
      handEdits: report.handEdits,
      skipped: report.skipped,
      head: report.head,
    });
    this.describer?.synced();
    this.warmSoon();
  }

  private failed(error: unknown, nextRetryAt: number): void {
    const described = describeAndroidFailure(error, this.options.host);
    if (described.log) this.options.log?.(`git sync failed: ${String(error)}`);
    this.set({ ...described.status, since: null, nextRetryAt });
  }

  /**
   * As the app leaves the screen (A825, #170 F8 as on the Mac): what waits is pushed, after the
   * push already running, all within CLOSING_SYNC_MS. Asked twice at once, both wait for the one
   * close. Out of time, a push with something waiting is stopped only when the app really leaves
   * (`leaving`: Home, Recents, the activity finishing; the app's background run pushes it soon);
   * a plain pause, as the file picker or the share sheet makes, never stops it (#174 delta
   * review). Nothing waiting, nothing is stopped.
   */
  beforeClose(leaving = false): Promise<void> {
    return this.scheduler.beforeClose(leaving);
  }

  private offlineStatus(): Partial<GitSyncStatus> {
    return {
      phase: 'offline',
      code: 'network',
      detail: 'This phone is offline. Changes stay on this phone and go once it is back online.',
      hostMessage: null,
      since: null,
      nextRetryAt: null,
    };
  }

  stop(): void {
    this.front = false;
    if (this.warming) clearTimeout(this.warming);
    this.warming = null;
    this.scheduler.stop();
    this.describer?.stop();
    for (const off of this.offs.splice(0)) off();
  }

  /** What is not pushed yet: notes with changes, and the folder tree as one. */
  pending(): readonly string[] {
    return this.engine ? pendingOf(this.engine) : [];
  }
}
