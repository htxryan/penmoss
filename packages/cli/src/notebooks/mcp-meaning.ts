/**
 * Search by meaning for `penmoss mcp` over every notebook (PEN-153, A1157, A1350, A1355, A1995):
 * one model, however many notebooks are served, in a process that is there only while something is
 * embedded (A2060), and each notebook has a meaning index of its own over the one vector cache.
 * While this process holds the Mac's one indexing lease, `MeaningIndexer` indexes every served
 * notebook, a slice at a time, in turn; without the lease a search embeds only within its small
 * budget. Whoever holds the lease, each notebook claims the vectors its notes use every ten
 * minutes, so the app's compaction keeps them.
 */
import { MeaningIndex } from '@penmoss/core/search';
import {
  INDEX_BATCH,
  INDEX_SLICE_MS,
  MeaningIndexer,
  RoundRobinQueue,
} from '@penmoss/embed/indexer';
import { LEASE_RETRY_MS } from '@penmoss/embed/lease-keeper';
import type { LocalMeaning, LocalNotebook } from '@penmoss/git-notebook/local';
import type { MeaningIo, OpenedMeaning } from '../io';
import { errorMessage } from './mcp-shared';

/** A search without the lease embeds at most this long of the chunks the cache lacks (A1157). */
const MCP_MEANING_BUDGET_MS = 300;
/** How long after an agent's edit the holder indexes it. */
const EDIT_INDEX_DELAY_MS = 1_000;
const INDEX_EVERY_MS = 30_000;
/** How often an MCP server renews its notebook's claim on the vectors it uses (PEN-134). */
const CLAIM_EVERY_MS = 10 * 60_000;

/** A notebook the model serves: a slot of `McpNotebooks`. */
export interface MeaningTarget {
  /** Stays the same while the notebook is served (the clone's local id). */
  readonly key: string;
  readonly name: string;
  /** Where its claim is kept: the clone's directory. */
  readonly owner: string;
  /** Reads its notes under the clone's lock, without counting as an agent's use. */
  read<T>(run: (notebook: LocalNotebook) => T | Promise<T>): Promise<T>;
  /** Searches by meaning with this from now on (null: by words), on every clone it opens. */
  give(meaning: LocalMeaning | null): void;
}

export interface SharedMeaningOptions {
  readonly indexEveryMs?: number;
  readonly leaseRetryMs?: number;
  readonly claimEveryMs?: number;
}

export class SharedMeaning {
  private opened: OpenedMeaning | null = null;
  private indexer: MeaningIndexer | null = null;
  private claimTimer: ReturnType<typeof setInterval> | null = null;
  private serving = true;
  private readonly indexes = new Map<string, MeaningIndex>();
  /** The notebooks with notes still to index, serviced round-robin. */
  private readonly queue = new RoundRobinQueue<string>();
  private opening: Promise<void> | null = null;

  constructor(
    private readonly meaning: MeaningIo,
    private readonly targets: () => readonly MeaningTarget[],
    private readonly log: (text: string) => void,
    private readonly options: SharedMeaningOptions = {},
  ) {}

  /** Checks the model's files and reads the vectors, once; calls wait for it, so meaning answers. */
  open(): Promise<void> {
    this.opening ??= this.openModel();
    return this.opening;
  }

  /** Whether this process indexes now (tests, logs). */
  get indexing(): boolean {
    return this.indexer?.held ?? false;
  }

  /** The notebooks served changed: the new ones search by meaning and are indexed. */
  served(): void {
    if (!this.opened) return;
    for (const target of this.targets()) {
      if (this.indexes.has(target.key)) continue;
      this.give(target);
      this.queue.add(target.key);
      void this.claim(target);
    }
    this.indexer?.schedule(0);
  }

  /** An agent's edit is found by meaning a moment after it settles (A1160). */
  edited(key: string): void {
    this.queue.add(key);
    this.indexer?.schedule(EDIT_INDEX_DELAY_MS);
  }

  /**
   * Settings → Semantic Search switched off while serving (A1158): the model closes and the
   * tools answer by words (the app removes the model and the vectors).
   */
  async stillOn(): Promise<void> {
    if (!this.opened) return;
    const status = await this.meaning.status().catch(() => null);
    if (status?.enabled && status.state === 'ready') return;
    const opened = this.opened;
    const indexer = this.indexer;
    if (!opened) return;
    this.opened = null;
    this.indexer = null;
    this.stopClaims();
    for (const target of this.targets()) target.give(null);
    this.indexes.clear();
    this.queue.clear();
    this.log('penmoss: Semantic Search is off: searching by words only');
    await indexer?.stop();
    await opened.close();
  }

  async close(): Promise<void> {
    this.serving = false;
    this.stopClaims();
    await this.opening;
    const indexer = this.indexer;
    const opened = this.opened;
    this.indexer = null;
    this.opened = null;
    // Drain any in-flight indexing slice before closing the model/cache (A1995).
    await indexer?.stop();
    await opened?.close();
  }

  private async openModel(): Promise<void> {
    try {
      const opened = await this.meaning.open('mcp', { apart: true });
      if (!opened) return;
      if (!this.serving) {
        await opened.close();
        return;
      }
      this.opened = opened;
      // Tried for at once and again every retryMs, so a holder that dies or quits is replaced
      // (A1350).
      const indexer = new MeaningIndexer({
        takeLease: () => opened.lease(),
        leaseRetryMs: this.options.leaseRetryMs ?? LEASE_RETRY_MS,
        errorRetryMs: null,
        onLeaseChange: (held) => {
          if (this.opened !== opened) return;
          for (const target of this.targets()) this.give(target);
          if (held) {
            this.log(
              `penmoss: indexing ${this.targets()
                .map((each) => each.name)
                .join(', ')} for meaning`,
            );
            for (const target of this.targets()) this.queue.add(target.key);
          } else {
            this.log('penmoss: another process indexes for meaning now');
          }
        },
        onSlice: () => this.slice(opened),
        log: (text) => this.log(`penmoss: ${text}`),
      });
      this.indexer = indexer;
      await indexer.start();
      this.served();
      this.claimTimer = setInterval(
        () => void this.claimAll(),
        this.options.claimEveryMs ?? CLAIM_EVERY_MS,
      );
      this.claimTimer.unref?.();
    } catch (error) {
      this.log(`penmoss: searching by words only: ${errorMessage(error)}`);
    }
  }

  private stopClaims(): void {
    if (this.claimTimer) clearInterval(this.claimTimer);
    this.claimTimer = null;
  }

  private indexOf(target: MeaningTarget): MeaningIndex {
    let index = this.indexes.get(target.key);
    if (!index) {
      index = new MeaningIndex(this.opened!.embedder, this.opened!.cache);
      this.indexes.set(target.key, index);
    }
    return index;
  }

  private give(target: MeaningTarget): void {
    if (!this.opened) return;
    target.give({
      index: this.indexOf(target),
      budgetMs: this.indexing ? 0 : MCP_MEANING_BUDGET_MS,
    });
  }

  /** One slice of one notebook, then the next notebook's turn. */
  private async slice(opened: OpenedMeaning): Promise<number | null> {
    if (this.opened !== opened || !this.serving) return null;
    const every = this.options.indexEveryMs ?? INDEX_EVERY_MS;
    const targets = this.targets();
    const target = this.queue.next(targets, (each) => each.key);
    if (!target) {
      // Every notebook indexed: look again later for what other writers pushed.
      for (const each of targets) this.queue.add(each.key);
      return every;
    }
    try {
      const index = this.indexOf(target);
      const notes = await target.read((notebook) => notebook.meaningNotes());
      if (this.opened !== opened || !this.serving) return null;
      await index.update(notes, { budgetMs: INDEX_SLICE_MS, batch: INDEX_BATCH });
      this.queue.markServiced(target.key);
      if (index.waiting === 0) this.queue.delete(target.key);
      return this.queue.size > 0 ? 0 : every;
    } catch (error) {
      this.log(`penmoss: indexing ${target.name} for meaning stopped: ${errorMessage(error)}`);
      this.queue.markServiced(target.key);
      this.queue.delete(target.key);
      return this.queue.size > 0 ? 0 : every;
    }
  }

  private async claimAll(): Promise<void> {
    for (const target of this.targets()) await this.claim(target);
  }

  /**
   * Whoever holds the lease, the notebook claims the vectors its notes use, so the app's
   * compaction keeps them though the app may never open it (PEN-134, A1355).
   */
  private async claim(target: MeaningTarget): Promise<void> {
    const opened = this.opened;
    const claim = opened?.cache.claim?.bind(opened.cache);
    if (!opened || !claim || !this.serving) return;
    try {
      const index = this.indexOf(target);
      const notes = await target.read((notebook) => notebook.meaningNotes());
      await index.update(notes, { embed: false });
      await claim(target.owner, index.usedKeys());
    } catch (error) {
      this.log(`penmoss: could not claim ${target.name}'s vectors: ${errorMessage(error)}`);
    }
  }
}
