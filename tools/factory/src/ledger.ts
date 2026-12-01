/**
 * The run ledger, runs.jsonl (F3, F9: out of ui/model.ts): one event per line, and the card a
 * run belongs to. The UI, the report and CI's failure handling all read it from here, and the
 * host appends to it (`appendLedger`).
 */
import { randomBytes } from 'node:crypto';
import { appendFileSync } from 'node:fs';
import type { FactoryConfig } from './config.ts';
import { ledgerIn, stateOf } from './state-paths.ts';

export interface LedgerEvent {
  /** When it was appended; '' for a hand-written line without one. */
  readonly at: string;
  readonly run: string;
  readonly event: string;
  /** The card, on the events that name it (`claimed`); otherwise the run ID's prefix. */
  readonly issue?: number;
  readonly [detail: string]: unknown;
}

/** The ledger's events in order, skipping torn lines (a crash) and lines with no run or event. */
export function parseLedger(text: string): LedgerEvent[] {
  const events: LedgerEvent[] = [];
  for (const line of text.split('\n')) {
    if (!line.trim()) continue;
    try {
      const e = JSON.parse(line) as Partial<LedgerEvent>;
      if (typeof e.run === 'string' && typeof e.event === 'string')
        events.push({ ...e, at: typeof e.at === 'string' ? e.at : '' } as LedgerEvent);
    } catch {
      // A torn line from a crash.
    }
  }
  return events;
}

/**
 * A new run's ID: the card's number first, which `issueOfRun` reads back, then the time and a
 * random tail so two runs started in the same millisecond differ.
 */
export const newRunId = (issue: number): string =>
  `${issue}-${Date.now().toString(36)}-${randomBytes(2).toString('hex')}`;

/** The card a run ID (`newRunId`, or a merge's `<n>-merge-…`) belongs to. */
export const issueOfRun = (run: string): number => Number(run.split('-')[0]);

export const issueOf = (e: LedgerEvent): number =>
  typeof e.issue === 'number' ? e.issue : issueOfRun(e.run);

/**
 * Appends one event to the run ledger (`runs.jsonl`), which `factory:report`, the daemon's
 * recovery (`unfinishedClaims`) and the UI read: `{ at, run, event, ...detail }`.
 */
export function appendLedger(
  config: FactoryConfig,
  entry: { readonly run: string; readonly event: string; readonly [key: string]: unknown },
): void {
  appendFileSync(
    ledgerIn(stateOf(config)),
    `${JSON.stringify({ at: new Date().toISOString(), ...entry })}\n`,
  );
}
