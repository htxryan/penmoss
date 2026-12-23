/**
 * The files of a notebook too big for GitHub to list (`ArchiveTransport`, A2016), kept in the
 * engine's store: whole, and beside it what changed since, so a sync that changed one note
 * doesn't write 100,000 paths again.
 */
import { differing, patched, type Files, type Listings } from '../archive-transport';
import type { EngineKv } from './engine-store';

const LISTING = 'listing';
const LATER = 'listing:later';
/** This many files changed, and the whole list is written again. */
const MAX_LATER = 1_000;

interface Later {
  readonly head: string;
  readonly changes: ReadonlyMap<string, string | null>;
}

export class KvListings implements Listings {
  /** The whole list as stored, without what came later. */
  private whole: Files | null = null;

  constructor(private readonly kv: EngineKv) {}

  async load(): Promise<{ readonly head: string; readonly files: Files } | null> {
    const whole = (await this.kv.get(LISTING)) as Files | undefined;
    const later = (await this.kv.get(LATER)) as Later | undefined;
    if (!whole || !later) return null;
    this.whole = whole;
    return { head: later.head, files: patched(whole, later.changes) };
  }

  async save(head: string, files: Files): Promise<void> {
    const paths = this.whole && differing(this.whole, files);
    if (paths && paths.length <= MAX_LATER) {
      const changes = new Map(paths.map((path) => [path, files.get(path) ?? null]));
      await this.kv.write([[LATER, { head, changes } satisfies Later]]);
      return;
    }
    await this.kv.write([
      [LISTING, files],
      [LATER, { head, changes: new Map() } satisfies Later],
    ]);
    this.whole = files;
  }
}
