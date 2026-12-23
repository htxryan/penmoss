/**
 * `@penmoss/git-notebook/host` (T50 G3, G7; completes A1510): what a client's engine host is built
 * on, the same on the Mac and on Android. The engine's own store (`EngineStorage` over an
 * `EngineKv`), the shared `SyncScheduler`, and the sync's cadence, bounds and failure wording.
 */
export * from './engine-store';
export { KvListings } from './listings';
export {
  describeFailure,
  FRONT_PULL_GAP_MS,
  pendingOf,
  persistStorage,
  PULL_EVERY_MIN,
  PUSH_DELAY_S,
  SyncTimeout,
  type FailureWords,
} from './sync';
export { SyncScheduler, type SyncReason, type SyncSchedulerOptions } from './scheduler';
