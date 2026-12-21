/**
 * One indexer per Mac (A1157): `~/.penmoss/vectors/indexer.lease`, a lock file naming its holder
 * and kept fresh by a heartbeat. The holder embeds notes and compacts the cache; everyone else
 * reads vectors and embeds only queries. A lease whose heartbeat stopped (its process died or
 * hung) is taken over, and so is a fresh one whose process is gone. The app's service, which sees
 * every open notebook, also takes the lease from a live `penmoss mcp` or `penmoss search`, which
 * index only their own notebook (A1350). A holder that finds the file no longer names it has
 * lost the lease and says so through `onLost`.
 *
 * Moving a lease aside is a compare-and-swap (A1373): a taker holds a short takeover lock
 * (`indexer.lease.takeover`), reads the lease again under it, and moves it aside only if it is
 * still the very lease it judged (its token and heartbeat), so two takers racing for a stale lease
 * never move aside the fresh one the first of them just made. The file mechanics are core's
 * `node/exclusive-file`, shared with the notebook lock (A839).
 */
import { randomUUID } from 'node:crypto';
import { mkdir, unlink, utimes } from 'node:fs/promises';
import { join } from 'node:path';
import {
  createExclusive,
  type FileStamp,
  processAlive,
  readStamp,
  removeIfUnchanged,
  sameStamp,
  withTakeoverGuard,
} from '@penmoss/core/node/exclusive-file';
import { bestEffort } from '@penmoss/core/best-effort';

export interface LeaseHolder {
  readonly writer: string;
  readonly pid: number;
  readonly token: string;
}

export interface LeaseOptions {
  /** A heartbeat older than this means the holder is gone (ms, default 30 s). */
  readonly staleMs?: number;
  /** How often the holder touches the file (ms, default 5 s). */
  readonly heartbeatMs?: number;
  readonly onLost?: () => void;
  /** Tests: the clock the heartbeat's age is measured on (default `Date.now`). */
  readonly now?: () => number;
  /** Tests: whether a pid runs on this Mac (default: `kill(pid, 0)`). */
  readonly alive?: (pid: number) => boolean;
  /** Tests: the pid written as this holder's (default `process.pid`). */
  readonly pid?: number;
}

/**
 * Whether `taker` takes the lease from a live `holder` (A1350): only the app's service does, from
 * anyone but another app, since it indexes every open notebook and the CLI only its one.
 */
export function outranks(taker: string, holder: string): boolean {
  return taker === 'app' && holder !== 'app';
}

export function leasePath(home: string): string {
  return join(home, 'vectors', 'indexer.lease');
}

/** A takeover lock this old was left by a taker that died mid-takeover (it takes milliseconds). */
const TAKEOVER_STALE_MS = 5_000;
/** How long a taker waits for another's takeover before reading the lease again. */
const TAKEOVER_WAIT_MS = 15;

interface Found extends FileStamp {
  readonly holder: LeaseHolder;
}

async function readHolder(path: string): Promise<Found | undefined> {
  const stamp = await readStamp(path);
  if (!stamp) return undefined;
  try {
    return { ...stamp, holder: JSON.parse(stamp.text) as LeaseHolder };
  } catch {
    // Half written: as good as stale once it is old.
    return { ...stamp, holder: { writer: '', pid: 0, token: '' } };
  }
}

/** Who holds the lease now, if anyone live does. */
export async function leaseHolder(
  home: string,
  staleMs = 30_000,
  now: () => number = Date.now,
): Promise<LeaseHolder | undefined> {
  const found = await readHolder(leasePath(home));
  if (!found || now() - found.mtimeMs > staleMs) return undefined;
  return found.holder;
}

export class Lease {
  private timer: ReturnType<typeof setInterval> | undefined;
  private lost = false;

  private constructor(
    private readonly path: string,
    readonly holder: LeaseHolder,
    private readonly options: LeaseOptions,
  ) {}

  /** Takes the lease, or answers undefined while a live process holds it. */
  static async acquire(
    home: string,
    writer: string,
    options: LeaseOptions = {},
  ): Promise<Lease | undefined> {
    const path = leasePath(home);
    await mkdir(join(home, 'vectors'), { recursive: true });
    const holder: LeaseHolder = { writer, pid: options.pid ?? process.pid, token: randomUUID() };
    const now = options.now ?? Date.now;
    const isAlive = options.alive ?? processAlive;
    const staleMs = options.staleMs ?? 30_000;
    const start = () => {
      const lease = new Lease(path, holder, options);
      lease.start();
      return lease;
    };
    // A few rounds: another taker can slip in between moving a stale lease aside and writing ours,
    // or hold the takeover lock for a moment.
    for (let attempt = 0; attempt < 8; attempt++) {
      // Under the takeover lock too: a takeover moves the old lease aside before writing its own,
      // and a lease written in that moment would be taken back at once.
      const created = await withTakeoverGuard(
        path,
        () => createExclusive(path, JSON.stringify(holder), 0o644),
        { staleMs: TAKEOVER_STALE_MS, now },
      );
      if (!created.ran) {
        if (created.busy) await new Promise((resolve) => setTimeout(resolve, TAKEOVER_WAIT_MS));
        continue;
      }
      if (created.value) return start();
      const found = await readHolder(path);
      if (!found) continue;
      const fresh = now() - found.mtimeMs <= staleMs;
      // Another taker is writing it this moment: read it again once it has.
      if (fresh && found.holder.token === '') {
        await new Promise((resolve) => setTimeout(resolve, TAKEOVER_WAIT_MS));
        continue;
      }
      // Fresh but its process is gone (a crashed service): stale at once. The lease is this
      // Mac's, so the pid is too. A live holder keeps it, unless this is the app's service and the
      // holder an agent's `penmoss` (A1350): it learns at its next heartbeat that it lost it.
      if (fresh && isAlive(found.holder.pid) && !outranks(writer, found.holder.writer)) {
        return undefined;
      }
      // Stale (or outranked): move aside that lease and no other, then write ours (A1373).
      const took = await Lease.takeover(path, found, holder, now);
      if (took === 'ours') return start();
      if (took === 'busy') await new Promise((resolve) => setTimeout(resolve, TAKEOVER_WAIT_MS));
    }
    return undefined;
  }

  /**
   * Under the takeover lock: if the lease is still `found`, moves it aside and writes `holder`'s.
   * `again`: it changed (another taker's, a heartbeat), so the caller judges it afresh.
   */
  private static async takeover(
    path: string,
    found: Found,
    holder: LeaseHolder,
    now: () => number,
  ): Promise<'ours' | 'again' | 'busy'> {
    const result = await withTakeoverGuard(
      path,
      async () => {
        if (!sameStamp(await readHolder(path), found)) return 'again' as const;
        if (!(await removeIfUnchanged(path, found))) return 'again' as const;
        return (await createExclusive(path, JSON.stringify(holder), 0o644))
          ? ('ours' as const)
          : ('again' as const);
      },
      { staleMs: TAKEOVER_STALE_MS, now },
    );
    if (result.ran) return result.value;
    return result.busy ? 'busy' : 'again';
  }

  /** True while the file still names this holder. */
  async held(): Promise<boolean> {
    if (this.lost) return false;
    const found = await readHolder(this.path);
    if (found?.holder.token !== this.holder.token) this.lose();
    return !this.lost;
  }

  async release(): Promise<void> {
    this.stop();
    if (this.lost) return;
    this.lost = true;
    const found = await readHolder(this.path);
    if (found?.holder.token === this.holder.token) await bestEffort(unlink(this.path));
  }

  private start(): void {
    this.timer = setInterval(() => void this.beat(), this.options.heartbeatMs ?? 5_000);
    this.timer.unref();
  }

  private stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = undefined;
  }

  private async beat(): Promise<void> {
    if (!(await this.held())) return;
    const now = new Date();
    await bestEffort(utimes(this.path, now, now));
  }

  private lose(): void {
    if (this.lost) return;
    this.lost = true;
    this.stop();
    this.options.onLost?.();
  }
}
