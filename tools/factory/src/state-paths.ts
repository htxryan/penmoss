/**
 * The factory's state folder (`config.stateDir`): the run ledger, and each run's folder with the
 * files in it. Writers and readers (the host, the daemon, the UI) take the names from here.
 */
import { join } from 'node:path';
import { expandHome, type FactoryConfig } from './config.ts';

/** The state folder itself, `~` expanded. */
export const stateOf = (config: Pick<FactoryConfig, 'stateDir'>): string =>
  expandHome(config.stateDir);

/** The run ledger, `runs.jsonl` (ledger.ts). */
export const LEDGER = 'runs.jsonl';
export const ledgerIn = (state: string): string => join(state, LEDGER);

/** Each run's own folder, under `runs/`. */
export const RUNS = 'runs';
export const runDirIn = (state: string, runId: string): string => join(state, RUNS, runId);

/** The files a run's folder holds. */
export const RUN_FILES = {
  /** The agent's output, as the UI tails it. */
  agentLog: 'agent.log',
  /** The current session's chat link, while the session runs (the UI reads it). */
  chatUrl: 'chat-url',
  /** The agent's last `.factory/result.json`, copied out of the sandbox. */
  result: 'result.json',
} as const;
