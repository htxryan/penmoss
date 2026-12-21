/**
 * The Mac app's embedding service (T76, A1152, A1157, A1158): what runs in its utility process.
 * It downloads the model in the background unless Semantic Search is off, opens it, takes the
 * indexing lease, keeps one `MeaningIndex` per open notebook from the notes the page sends, and
 * answers the page's queries. As the lease holder that sees every open notebook, it is the one
 * process that compacts the shared cache, and it takes the lease from an agent's `penmoss mcp`
 * as it starts (A1350); without the lease it keeps trying. Off stops it all and keeps the
 * model and vectors, so On is quick again; Delete Model removes them and switches it off (A1566).
 * Recreate Index… and Delete Index… remove the vectors alone (A1595).
 */
import { MeaningIndex, type MeaningHit, type MeaningNote } from '@penmoss/core/search';
import type { NoteSection } from '@penmoss/core/search';
import { LeaseKeeper } from './lease-keeper';
import type { NodeMeaning, OpenedMeaning } from './node-meaning';
import { bestEffort } from '@penmoss/core/best-effort';

/** What the service needs of `NodeMeaning` (tests give it a fake embedder). */
export type MeaningSource = Pick<
  NodeMeaning,
  'status' | 'fetch' | 'remove' | 'open' | 'setEnabled' | 'removeIndex' | 'indexBytes'
>;

export type ServiceState =
  'off' | 'absent' | 'downloading' | 'opening' | 'indexing' | 'ready' | 'failed';

/** What Settings → Semantic Search shows (A1158). */
export interface ServiceStatus {
  readonly state: ServiceState;
  readonly enabled: boolean;
  /** The model's id, its bytes on disk and its full size, and its licence (A1151). */
  readonly model: string;
  readonly modelBytes: number;
  readonly totalBytes: number;
  readonly license: { readonly name: string; readonly url: string };
  /** While downloading. */
  readonly received?: number;
  /** Notes with vectors, of the open notebooks' notes. */
  readonly indexed: number;
  /** The bytes this model's vectors take on this Mac (the index Delete Index… removes, A1595). */
  readonly indexBytes: number;
  readonly total: number;
  /**
   * Another app on this Mac holds the lease, so this one only searches: notes it has not indexed
   * wait (A1350).
   */
  readonly leaseElsewhere?: boolean;
  readonly error?: string;
}

/** A note as the page sends it: its sections only when this service does not have them yet. */
export interface ServiceNote {
  readonly id: string;
  readonly version: string | number;
  readonly title?: string;
  readonly sections?: readonly NoteSection[];
}

export interface MeaningServiceOptions {
  /** Download the model at start when it is not here (default true; A1158's "on by default"). */
  readonly download?: boolean;
  /** One indexing slice (ms) and chunks per run, so a query waits little (A1160). */
  readonly sliceMs?: number;
  readonly batch?: number;
  /** How often to try for the lease while another process holds it, or check it still has it (ms). */
  readonly leaseRetryMs?: number;
  /** Compact at most this often (ms), once indexing has caught up. */
  readonly compactEveryMs?: number;
  readonly log?: (text: string) => void;
}

interface Notebook {
  /** The notes as last sent, with their sections; kept while the model is not open yet. */
  notes: Map<string, MeaningNote>;
  /** Made once the model opens. */
  index: MeaningIndex | null;
  /** The notes the page has, sections or not. */
  total: number;
}

export class MeaningService {
  private state: ServiceState = 'absent';
  private enabled = true;
  private received: number | undefined;
  private error: string | undefined;
  private opened: OpenedMeaning | null = null;
  /** Tries for the indexing lease while the model is open (A1157, A1350). */
  private keeper: LeaseKeeper | null = null;
  private readonly notebooks = new Map<string, Notebook>();
  private starting: Promise<void> | null = null;
  private indexing = false;
  /** Notes changed while a run was under way, which may have read them before: one more run. */
  private indexAgain = false;
  private indexTimer: ReturnType<typeof setTimeout> | null = null;
  /** The indexing run under way, which Off waits for. */
  private slice: Promise<void> | null = null;
  /** The first compaction waits a while too, so every open notebook has been sent. */
  private lastCompaction = Date.now();
  private download: AbortController | null = null;
  private stopped = false;
  /** Recreate Index… or Delete Index… under way: no indexing run starts (A1595). */
  private removing = false;

  constructor(
    private readonly node: MeaningSource,
    private readonly emit: (status: ServiceStatus) => void,
    private readonly options: MeaningServiceOptions = {},
  ) {}

  /** Starts (or restarts after On): download if needed, open, take the lease. */
  start(): Promise<void> {
    this.starting ??= this.doStart().finally(() => {
      this.starting = null;
    });
    return this.starting;
  }

  async status(): Promise<ServiceStatus> {
    // As things are now: the disk is read after.
    let indexed = 0;
    let total = 0;
    for (const notebook of this.notebooks.values()) {
      indexed += notebook.index?.coverage().indexed ?? 0;
      total += notebook.total;
    }
    const now = {
      state: this.state,
      enabled: this.enabled,
      ...(this.received !== undefined ? { received: this.received } : {}),
      indexed,
      total,
      ...(this.opened && !this.keeper?.held ? { leaseElsewhere: true } : {}),
      ...(this.error ? { error: this.error } : {}),
    };
    const disk = await this.node.status();
    return {
      ...now,
      indexBytes: await this.node.indexBytes(),
      model: disk.model,
      modelBytes: disk.bytes,
      totalBytes: disk.totalBytes,
      license: disk.license,
    };
  }

  /**
   * The page's notes for one notebook, every live note with its version. Answers the ids it
   * needs the sections of (new to it, or changed), which the page sends next.
   */
  async update(notebookId: string, notes: readonly ServiceNote[]): Promise<string[]> {
    if (!this.enabled) return [];
    const notebook = this.notebook(notebookId);
    const next = new Map<string, MeaningNote>();
    const need: string[] = [];
    for (const note of notes) {
      const known = notebook.notes.get(note.id);
      if (note.sections && note.title !== undefined) {
        next.set(note.id, {
          id: note.id,
          version: note.version,
          title: note.title,
          sections: note.sections,
        });
      } else {
        // A changed note keeps its last text, and its vectors, until the new one comes.
        if (known) next.set(note.id, known);
        if (known?.version !== note.version) need.push(note.id);
      }
    }
    notebook.notes = next;
    notebook.total = notes.length;
    this.indexSoon(0);
    await this.emitStatus();
    return need;
  }

  /**
   * Forgets a notebook the page removed (A1373): it leaves "covers N of M", indexing and
   * compaction's keep set, and the page hears the new count.
   */
  async close(notebookId: string): Promise<void> {
    if (!this.notebooks.delete(notebookId)) return;
    await this.emitStatus();
  }

  /**
   * Meaning's hits for a query in one notebook (A1155's other list), or null while the model is
   * not open (the page then searches by words alone). `ids`: only these notes (the page's filters).
   */
  async search(
    notebookId: string,
    query: string,
    options: { readonly limit?: number; readonly ids?: readonly string[] } = {},
  ): Promise<MeaningHit[] | null> {
    const notebook = this.notebooks.get(notebookId);
    if (!this.opened || !notebook) return null;
    const index = this.indexOf(notebook);
    const allowed = options.ids ? new Set(options.ids) : null;
    // Take what other processes indexed meanwhile, embedding nothing (A1157).
    await index.update(notebook.notes.values(), { embed: false });
    // Notes without vectors and nobody here indexing them: try for the lease now, not in 30 s.
    if (!this.keeper?.held && index.coverage().indexed < notebook.total) {
      void this.keeper?.check();
    }
    return index.search(query, {
      ...(options.limit !== undefined ? { limit: options.limit } : {}),
      ...(allowed ? { filter: (id: string) => allowed.has(id) } : {}),
    });
  }

  /** Search by meaning's floor for the page's fusion (A1155), once the model is open. */
  floor(): number | null {
    return this.opened?.embedder.floor ?? null;
  }

  /**
   * Settings → Semantic Search (A1158, A1566): Off stops everything (the download, the indexing,
   * the model and the lease) and search goes by words; the model and the vectors stay, so On opens
   * them again without a download. On starts again.
   */
  async setEnabled(enabled: boolean): Promise<ServiceStatus> {
    await this.node.setEnabled(enabled);
    if (!enabled) {
      await this.switchOff();
    } else {
      this.enabled = true;
      void this.start();
    }
    return this.emitStatus();
  }

  /**
   * Settings → Semantic Search → Delete Model… (A1566): switches it off, then deletes the model
   * this Mac downloaded and the vectors made with it, and nothing else in `~/.penmoss`. On again
   * downloads the model again.
   */
  async removeModel(): Promise<ServiceStatus> {
    await this.node.setEnabled(false);
    await this.switchOff();
    await this.node.remove();
    return this.emitStatus();
  }

  /**
   * Settings → Semantic Search → Recreate Index… (on) and Delete Index… (off) (A1595): the
   * indexing run under way stops after the chunk it is embedding and its writes, and no other
   * starts; then this model's vectors go from disk and every notebook's index with them, so no
   * half-written index is left. The model stays. On, the notes are indexed again from the start;
   * off, that is all.
   */
  async removeIndex(): Promise<ServiceStatus> {
    this.removing = true;
    try {
      if (this.indexTimer) clearTimeout(this.indexTimer);
      this.indexTimer = null;
      await bestEffort(this.slice);
      this.slice = null;
      await this.node.removeIndex();
      this.opened?.cache.forget();
      for (const notebook of this.notebooks.values()) notebook.index = null;
    } finally {
      this.removing = false;
    }
    if (this.enabled && this.opened) {
      this.state = 'indexing';
      this.indexSoon(0);
    }
    return this.emitStatus();
  }

  /** Off: the download stops, the indexing run under way finishes, the model closes. */
  private async switchOff(): Promise<void> {
    this.enabled = false;
    this.download?.abort();
    await bestEffort(this.starting);
    await this.shut();
    this.notebooks.clear();
    this.state = 'off';
    this.error = undefined;
    this.received = undefined;
  }

  /** Lets go of the model and the lease (the app quitting). */
  async stop(): Promise<void> {
    this.stopped = true;
    this.download?.abort();
    await bestEffort(this.starting);
    await this.shut();
  }

  private notebook(id: string): Notebook {
    let notebook = this.notebooks.get(id);
    if (!notebook) {
      notebook = { notes: new Map(), index: null, total: 0 };
      this.notebooks.set(id, notebook);
    }
    return notebook;
  }

  /** The notebook's index on the open model. */
  private indexOf(notebook: Notebook): MeaningIndex {
    const opened = this.opened!;
    if (notebook.index?.embedder !== opened.embedder) {
      notebook.index = new MeaningIndex(opened.embedder, opened.cache);
    }
    return notebook.index;
  }

  private async doStart(): Promise<void> {
    const disk = await this.node.status();
    this.enabled = disk.enabled;
    if (!disk.enabled) {
      this.state = 'off';
      await this.emitStatus();
      return;
    }
    try {
      if (disk.state !== 'ready') {
        if (this.options.download === false) {
          this.state = 'absent';
          await this.emitStatus();
          return;
        }
        // Off can cancel the download from here on.
        this.download = new AbortController();
        this.state = 'downloading';
        this.received = disk.bytes;
        await this.emitStatus();
        let shown = 0;
        await this.node.fetch((received, total) => {
          this.received = received;
          // Progress at most every 1%, so the page is not flooded.
          if (received - shown >= total / 100 || received === total) {
            shown = received;
            void this.emitStatus();
          }
        }, this.download.signal);
        this.download = null;
        this.received = undefined;
      }
      if (this.stopped || !this.enabled) return;
      this.state = 'opening';
      await this.emitStatus();
      this.opened = await this.node.open('app');
      if (!this.opened) {
        this.state = 'absent';
        await this.emitStatus();
        return;
      }
      await this.takeLease(this.opened);
      this.state = 'indexing';
      this.error = undefined;
      await this.emitStatus();
      this.indexSoon(0);
    } catch (error) {
      this.download = null;
      if (!this.enabled || this.stopped) return;
      this.state = 'failed';
      this.error = error instanceof Error ? error.message : String(error);
      this.options.log?.(`[meaning] ${this.error}`);
      await this.emitStatus();
    }
  }

  /** Takes the lease now, and keeps trying for it (and checking it) while the model is open. */
  private async takeLease(opened: OpenedMeaning): Promise<void> {
    if (this.keeper) return;
    const keeper = new LeaseKeeper(() => opened.lease(), {
      retryMs: this.options.leaseRetryMs ?? 30_000,
      onChange: (held) => {
        if (this.keeper !== keeper) return;
        if (held) this.indexSoon(0);
        void this.emitStatus();
      },
      ...(this.options.log
        ? { log: (text: string) => this.options.log!(`[meaning] ${text}`) }
        : {}),
    });
    this.keeper = keeper;
    await keeper.start();
  }

  private indexSoon(ms: number): void {
    if (!this.opened || !this.keeper?.held || this.stopped || this.removing) return;
    if (this.indexTimer) clearTimeout(this.indexTimer);
    this.indexTimer = setTimeout(() => {
      // A run under way may have read the notes before this change: it runs again once done,
      // and Off still waits for the run under way.
      if (this.indexing) {
        this.indexAgain = true;
        return;
      }
      this.slice = this.indexSlice();
    }, ms);
    this.indexTimer.unref?.();
  }

  /** One slice: each notebook's missing chunks for a few seconds, then again until caught up. */
  private async indexSlice(): Promise<void> {
    if (this.indexing || !this.opened || !this.keeper?.held) return;
    this.indexing = true;
    this.indexAgain = false;
    try {
      // Lost it (a hang let another take it over): the keeper tries again.
      if (!(await this.keeper.check())) return;
      let waiting = 0;
      for (const notebook of this.notebooks.values()) {
        // Off, or the index being removed: stop between notebooks, its writes done.
        if (!this.opened || this.removing) return;
        const index = this.indexOf(notebook);
        await index.update(notebook.notes.values(), {
          budgetMs: this.options.sliceMs ?? 5_000,
          batch: this.options.batch ?? 2,
        });
        waiting += index.waiting;
      }
      this.state = waiting > 0 ? 'indexing' : 'ready';
      await this.emitStatus();
      if (waiting > 0) {
        this.indexSoon(0);
      } else if (
        Date.now() - this.lastCompaction >= (this.options.compactEveryMs ?? 60 * 60_000) &&
        this.everyNoteSent()
      ) {
        const keep = new Set<string>();
        for (const notebook of this.notebooks.values()) {
          for (const key of notebook.index?.index.keys() ?? []) keep.add(key);
        }
        if (keep.size > 0) {
          this.lastCompaction = Date.now();
          const dropped = await this.opened.cache.compact(keep);
          if (dropped > 0)
            this.options.log?.(`[meaning] collected ${dropped} vectors no note uses`);
        }
      }
    } catch (error) {
      this.options.log?.(
        `[meaning] indexing failed: ${error instanceof Error ? error.message : String(error)}`,
      );
      this.indexSoon(30_000);
    } finally {
      this.indexing = false;
      if (this.indexAgain) {
        this.indexAgain = false;
        this.indexSoon(0);
      }
    }
  }

  /**
   * Every notebook has sent the text of each of its notes (A1373): until then a notebook's keys
   * are not all known, and compaction would drop the vectors of the notes still to come.
   */
  private everyNoteSent(): boolean {
    for (const notebook of this.notebooks.values()) {
      if (notebook.notes.size < notebook.total) return false;
    }
    return true;
  }

  private async shut(): Promise<void> {
    const opened = this.opened;
    const keeper = this.keeper;
    this.opened = null;
    this.keeper = null;
    if (this.indexTimer) clearTimeout(this.indexTimer);
    this.indexTimer = null;
    // An indexing run under way finishes its writes first, so Off's removal is the last word.
    await bestEffort(this.slice);
    this.slice = null;
    await keeper?.stop();
    for (const notebook of this.notebooks.values()) notebook.index = null;
    await opened?.close();
  }

  private async emitStatus(): Promise<ServiceStatus> {
    const status = await this.status();
    this.emit(status);
    return status;
  }
}
