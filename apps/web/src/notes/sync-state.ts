/**
 * Derived sync status and IndexedDB storage hooks for a source's `Notes` (A860): combines the
 * git engine's pending/phase state with IndexedDB upgrade/blocked notices into a single stable
 * `AppSyncState` snapshot.
 */
import { createEmitter } from '../store';
import {
  isReserved,
  type AppSyncState,
  type LocalSyncBackend,
  type StoreHooks,
} from './service-types';

const INITIAL_SYNC: AppSyncState = { phase: 'syncing', pending: 0, detail: null };

export class SyncStateTracker {
  private sync: AppSyncState = INITIAL_SYNC;
  private storageProblem: string | null = null;
  private readonly listeners = createEmitter();

  constructor(
    private readonly backend: LocalSyncBackend,
    private readonly flushAll: () => Promise<void>,
  ) {}

  subscribe = (listener: () => void): (() => void) => this.listeners.subscribe(listener);

  state = (): AppSyncState => this.sync;

  changed(): void {
    const next = this.compute();
    const current = this.sync;
    if (
      current.phase === next.phase &&
      current.pending === next.pending &&
      current.detail === next.detail &&
      (current.reason ?? null) === (next.reason ?? null)
    ) {
      return;
    }
    this.sync = next;
    this.listeners.emit();
  }

  storeHooks(): StoreHooks {
    return {
      onBlocked: () => {
        this.storageProblem = 'Close other Penmoss windows to finish updating';
        this.changed();
      },
      onVersionChange: async () => {
        await this.flushAll();
        this.storageProblem = 'Penmoss was updated in another window: reload this one';
        this.changed();
      },
    };
  }

  private compute(): AppSyncState {
    if (this.storageProblem) {
      return { phase: 'stopped', pending: 0, detail: this.storageProblem, reason: 'storage' };
    }
    const local = this.backend.state();
    const pending = [...local.pending].filter((id) => !isReserved(id)).length;
    if (local.phase === 'stopped') {
      return { phase: 'stopped', pending, detail: local.detail, reason: 'git' };
    }
    const phase = local.phase === 'synced' && pending > 0 ? 'syncing' : local.phase;
    return { phase, pending, detail: local.detail };
  }
}
