/**
 * In-flight local writes and their snapshots (A626, A640): remembers the latest snapshot of each
 * note whose IndexedDB write is still running, so reopening the note never reads a stale record
 * and `pagehide` can persist closed notes synchronously.
 */
import type { ReplicaSnapshot } from '../store';
import type { LocalNotes } from './service-types';
import { bestEffort } from '@penmoss/core/best-effort';

/** The source of a closed note's in-flight snapshot kept as the page goes (A626, A640). */
const SNAPSHOT_SOURCE = 'snapshot';

export class NoteWriteTracker {
  private readonly writes = new Map<string, Promise<void>>();
  private readonly inMemory = new Map<string, ReplicaSnapshot>();

  /**
   * Remembers a write of `snapshot` until it (and every earlier write of the note) has landed;
   * until then the note opens from `snapshot`. A write that fails keeps its snapshot (writes
   * retry until they land).
   */
  track(
    id: string,
    write: Promise<void>,
    snapshot: ReplicaSnapshot,
    opened: () => LocalNotes | null,
  ): void {
    const all = Promise.all([this.writes.get(id), write]).then(() => undefined);
    this.writes.set(id, all);
    this.inMemory.set(id, snapshot);
    void all.then(
      () => {
        if (this.writes.get(id) !== all) return;
        this.writes.delete(id);
        this.inMemory.delete(id);
        // Stored: what the page kept of the snapshot as it hid needs no merging in.
        opened()?.forgetUnload?.(id, SNAPSHOT_SOURCE);
      },
      () => undefined,
    );
  }

  /** Resolves once this note's local writes in flight have finished. */
  settled(id: string): Promise<void> {
    return bestEffort(this.writes.get(id) ?? Promise.resolve());
  }

  /** Latest in-memory snapshot for a note with a write in flight, if any. */
  snapshotOf(id: string): ReplicaSnapshot | undefined {
    return this.inMemory.get(id);
  }

  /** All writes currently in flight (for `saveAll`). */
  pending(): Iterable<Promise<void>> {
    return this.writes.values();
  }

  /** Persists every closed note's in-flight snapshot synchronously on `pagehide` (A626). */
  saveAllOnUnload(store: LocalNotes | null): void {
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
}
