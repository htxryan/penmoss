/**
 * Shared machinery for serving notebooks over MCP (T13, A1990): the Cloudflare relay's Durable
 * Object copies and the CLI's local `penmoss mcp` clones both serialize work per notebook, pull
 * before stale reads, debounce pushes after writes settle, disambiguate clashing notebook names
 * and collect per-notebook plugin specs.
 *
 * Portable (zero `node:*` imports) so Cloudflare workerd runs it unchanged, and exported on its
 * own subpath (`@penmoss/git-notebook/served`) so `@penmoss/plugins/agent` stays out of the
 * Android editor bundle.
 */
import {
  mergeAgentBlocks,
  mergeAgentKinds,
  type AgentBlock,
  type AgentKind,
  type NotebookAgentSpecs,
} from '@penmoss/plugins/agent';
import { NotebookBusy } from './router';
import { SlotQueue } from './slot-queue';

/** Deadline and notebook name for refusing a call that waits too long for a busy slot. */
export interface SlotBusy {
  readonly waitMs: number;
  readonly name: string;
}

/**
 * Schedules a served notebook slot's debounced push after writes settle.
 * The CLI uses `timeoutPushScheduler`; the relay backs it with its Durable Object alarm.
 */
export interface PushScheduler {
  /** Schedule a push (replacing any earlier scheduled push). */
  schedule(delayMs?: number): Promise<void> | void;
  /** Cancel any scheduled push (when edits are pushed or the host shuts down). */
  cancel(): Promise<void> | void;
}

/** Debounced `setTimeout` push scheduler for long-lived local servers (`penmoss mcp`). */
export function timeoutPushScheduler(
  delayMs: number,
  runPush: () => Promise<void> | void,
): PushScheduler {
  let timer: ReturnType<typeof setTimeout> | null = null;
  return {
    schedule(overrideMs) {
      if (timer !== null) clearTimeout(timer);
      timer = setTimeout(() => {
        timer = null;
        void runPush();
      }, overrideMs ?? delayMs);
    },
    cancel() {
      if (timer !== null) clearTimeout(timer);
      timer = null;
    },
  };
}

/**
 * Gives every served notebook a unique name: its own `baseName` when unique, or
 * `baseName (qualifier)` when two or more notebooks share the same base name.
 */
export function disambiguateNames<T>(
  items: readonly T[],
  baseName: (item: T) => string,
  qualifier: (item: T) => string,
): readonly { readonly name: string; readonly item: T }[] {
  const counts = new Map<string, number>();
  for (const item of items) {
    const base = baseName(item);
    counts.set(base, (counts.get(base) ?? 0) + 1);
  }
  return items.map((item) => {
    const base = baseName(item);
    return {
      name: (counts.get(base) ?? 0) > 1 ? `${base} (${qualifier(item)})` : base,
      item,
    };
  });
}

export interface CollectPluginSpecsOptions {
  /** Single-notebook mode (`--notebook`): keep that notebook's specs without merging names. */
  readonly single?: boolean;
  /** Optional transform applied to the final agent kind list (e.g. CLI `preview_page`). */
  readonly mapKinds?: (kinds: readonly AgentKind[]) => AgentKind[];
}

/**
 * Collects per-notebook plugin specs across served notebooks, isolating failures to one notebook
 * and merging kinds and blocks across notebooks (or preserving a single notebook's specs).
 */
export async function collectPluginSpecs<T>(
  entries: Iterable<readonly [string, T]>,
  loadSpecs: (name: string, item: T) => Promise<NotebookAgentSpecs>,
  onError: (name: string, error: unknown) => void,
  options: CollectPluginSpecsOptions = {},
): Promise<NotebookAgentSpecs> {
  const kinds = new Map<string, readonly AgentKind[]>();
  const blocks = new Map<string, readonly AgentBlock[]>();
  let first: string | null = null;
  for (const [name, item] of entries) {
    first ??= name;
    const specs = await loadSpecs(name, item).catch((error: unknown) => {
      onError(name, error);
      return { kinds: [], blocks: [] };
    });
    kinds.set(name, specs.kinds);
    blocks.set(name, specs.blocks);
  }
  const mapKinds = options.mapKinds ?? ((list: readonly AgentKind[]) => [...list]);
  if (options.single) {
    return {
      kinds: mapKinds(first !== null ? (kinds.get(first) ?? []) : []),
      blocks: first !== null ? [...(blocks.get(first) ?? [])] : [],
    };
  }
  return {
    kinds: mapKinds(mergeAgentKinds(kinds)),
    blocks: mergeAgentBlocks(blocks),
  };
}

export interface ServedSlotOptions<TOpen> {
  /**
   * Opens (or re-validates) the notebook handle and runs `work` on it (e.g. under a file lock in
   * the CLI, or opening the engine in the relay). Called strictly serially inside `SlotQueue`.
   */
  readonly runWithOpen: <T>(
    purpose: string,
    work: (open: TOpen) => Promise<T>,
    waitMs?: number,
  ) => Promise<T>;
  /** Lock/audit label passed to `runWithOpen` during `use`. Defaults to `'use'`. */
  readonly usePurpose?: string;
  /**
   * Optional readiness gate awaited before `use` enters the queue (e.g. the CLI's initial sync).
   * Raced against `busy.waitMs` when `busy` is supplied.
   */
  readonly ensureReady?: () => Promise<void>;
  /**
   * Optional guard checked inside the queue before freshness/pull (e.g. the relay's cold-failure
   * retry backoff).
   */
  readonly beforeUse?: () => Promise<void> | void;
  /** Whether the copy is fresh enough to answer a call without pulling first. */
  readonly isFresh: () => Promise<boolean> | boolean;
  /**
   * Pulls the notebook before a stale `use` call. Runs inside the same exclusive turn as `use`, so
   * it must work directly without re-entering this slot's queue.
   */
  readonly pullBeforeUse: () => Promise<void>;
  /**
   * Runs inside `runWithOpen` right after `use`'s callback returns; returns `true` if a push
   * should be scheduled. Defaults to returning `write`.
   */
  readonly afterUse?: (open: TOpen, write: boolean) => Promise<boolean> | boolean;
  /**
   * Pushes pending edits inside the slot's queue (invoked by `pushNow()`).
   * Returns `true` when edits still remain to push, `false` when clean.
   */
  readonly onPush: () => Promise<boolean>;
  /**
   * Optional handler when `onPush()` throws; returns a retry delay in ms to reschedule, or `null`
   * to leave rescheduling to the host.
   */
  readonly onPushError?: (error: unknown) => number | null;
  /** Schedules or cancels debounced pushes. */
  readonly push: PushScheduler;
}

async function waitWithBusy(ready: Promise<void>, busy: SlotBusy): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const outcome = await Promise.race([
      ready.then(() => 'ready' as const),
      new Promise<'late'>((resolve) => {
        timer = setTimeout(() => resolve('late'), busy.waitMs);
        timer.unref?.();
      }),
    ]);
    if (outcome === 'late') throw new NotebookBusy(busy.name);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * One served notebook's serial queue, freshness pull-before-use, and debounced push lifecycle.
 */
export class ServedSlot<TOpen> {
  private readonly queue = new SlotQueue();

  constructor(private readonly options: ServedSlotOptions<TOpen>) {}

  /** Runs a tool call on this slot: waits for readiness, pulls when stale, schedules push on write. */
  async use<T>(write: boolean, run: (open: TOpen) => Promise<T> | T, busy?: SlotBusy): Promise<T> {
    if (this.options.ensureReady) {
      const ready = this.options.ensureReady();
      if (busy) await waitWithBusy(ready, busy);
      else await ready;
    }
    return this.queue.run(async () => {
      await this.options.beforeUse?.();
      if (!(await this.options.isFresh())) await this.options.pullBeforeUse();
      let needsPush = false;
      const out = await this.options.runWithOpen(
        this.options.usePurpose ?? 'use',
        async (open) => {
          const result = await run(open);
          needsPush = this.options.afterUse ? await this.options.afterUse(open, write) : write;
          return result;
        },
        busy?.waitMs,
      );
      if (needsPush) await this.options.push.schedule();
      return out;
    }, busy);
  }

  /** Runs `work` exclusively with an opened handle (no freshness pull, no push scheduling). */
  withOpen<T>(purpose: string, work: (open: TOpen) => Promise<T>, busy?: SlotBusy): Promise<T> {
    return this.queue.run(() => this.options.runWithOpen(purpose, work, busy?.waitMs), busy);
  }

  /** Runs an arbitrary task exclusively on this slot's queue. */
  exclusive<T>(task: () => Promise<T>, busy?: SlotBusy): Promise<T> {
    return this.queue.run(task, busy);
  }

  /** Runs a scheduled push exclusively, rescheduling if edits remain or `onPushError` asks to retry. */
  pushNow(): Promise<void> {
    return this.queue.run(async () => {
      try {
        const more = await this.options.onPush();
        if (more) await this.options.push.schedule();
        else await this.options.push.cancel();
      } catch (error) {
        const retryMs = this.options.onPushError?.(error) ?? null;
        if (retryMs !== null) await this.options.push.schedule(retryMs);
      }
    });
  }

  /** Schedules a push through this slot's push scheduler. */
  schedulePush(delayMs?: number): Promise<void> | void {
    return this.options.push.schedule(delayMs);
  }

  /** Cancels any scheduled push. */
  stop(): Promise<void> | void {
    return this.options.push.cancel();
  }

  /** Resolves once everything currently queued on this slot has finished. */
  idle(): Promise<void> {
    return this.queue.idle();
  }
}
