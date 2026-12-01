import { execFileSync } from 'node:child_process';
import { loadConfig, parseConfig, type FactoryConfig, type TrackerName } from '../src/config.ts';
import type { BoardItem } from '../src/board.ts';
import type { Exec, ExecOptions, ExecResult } from '../src/exec.ts';

/** The checked-in config on GitHub's tracker, which most tests are written against. */
export function testConfig(): FactoryConfig {
  const loaded = loadConfig();
  if (!loaded.ok) throw new Error(loaded.error);
  return withTracker(loaded.config, 'github');
}

/** The checked-in config on Linear's tracker, with an owner set. */
export function linearConfig(): FactoryConfig {
  const loaded = loadConfig();
  if (!loaded.ok) throw new Error(loaded.error);
  const config = withTracker(loaded.config, 'linear');
  return { ...config, linear: { ...config.linear, owner: RYAN_LINEAR } };
}

/** The same config on another tracker, its status names and Blocked resolved again. */
export function withTracker(config: FactoryConfig, tracker: TrackerName): FactoryConfig {
  const resolved = parseConfig({ ...config, tracker });
  if (!resolved.ok) throw new Error(resolved.error);
  return resolved.config;
}

export const RYAN_LINEAR = '0b5e8c3a-1d2f-4a6b-9c7d-112233445566';

/**
 * A card on the board. It carries the factory's opt-in label (A1296) besides any it is given;
 * `optedOut` leaves it off.
 */
export function item(
  number: number,
  overrides: Partial<BoardItem> & { readonly optedOut?: boolean } = {},
): BoardItem {
  const { optedOut, ...rest } = overrides;
  return {
    itemId: `PVTI_${number}`,
    number,
    key: `#${number}`,
    title: `Issue ${number}`,
    url: `https://github.com/htxryan/penmoss/issues/${number}`,
    repo: 'htxryan/penmoss',
    state: 'OPEN',
    author: 'htxryan',
    status: 'Ready',
    blocked: false,
    position: number,
    ...rest,
    labels: [...(optedOut ? [] : ['factory']), ...(rest.labels ?? [])],
  };
}

/** One command a fake `Exec` was asked to run. */
export interface ExecCall {
  readonly cmd: string;
  readonly args: readonly string[];
  readonly options: ExecOptions | undefined;
}

/**
 * A fake `Exec` that keeps every call and answers each with `respond`'s result (empty output
 * and exit 0 where it says nothing).
 */
export function recordingExec(respond: (call: ExecCall) => Partial<ExecResult> = () => ({})): {
  exec: Exec;
  calls: ExecCall[];
} {
  const calls: ExecCall[] = [];
  const exec: Exec = (cmd, args, options) => {
    const call = { cmd, args, options };
    calls.push(call);
    return Promise.resolve({ code: 0, stdout: '', stderr: '', ...respond(call) });
  };
  return { exec, calls };
}

/** Real git in `dir` with a throwaway identity, for tests that build a repository: its trimmed stdout. */
export const realGit = (dir: string, ...args: string[]): string =>
  execFileSync('git', ['-C', dir, '-c', 'user.name=t', '-c', 'user.email=t@t', ...args], {
    encoding: 'utf8',
  }).trim();
