/**
 * The factory's LaunchAgents under launchd (T24 of PEN-219 moved them out of code.ts): stopping
 * them and waiting until launchd has let them go, loading them again with retries, and
 * `factory:start`.
 */
import { existsSync } from 'node:fs';
import type { Exec } from './exec.ts';
import { LABEL, plistPath, UI_LABEL, UPDATER_LABEL } from './launchd.ts';

export interface AgentDeps {
  readonly exec: Exec;
  readonly home: string;
  readonly uid: string;
  /** The Node that runs the LaunchAgents: the one running this command. */
  readonly node: string;
  readonly log: (line: string) => void;
  /** Waits between launchctl's checks: bootout returns before launchd has removed the service. */
  readonly sleep: (ms: number) => Promise<void>;
}

/** The daemon and the UI: what an update stops and starts again. */
const AGENTS = [
  [LABEL, 'daemon', 'daemon.log'],
  [UI_LABEL, 'ui', 'ui.log'],
] as const;

/** The updater too: it runs the updates, so an update never stops it (updater.ts). */
export const ALL_AGENTS = [...AGENTS, [UPDATER_LABEL, 'updater', 'updater.log']] as const;

const service = (deps: AgentDeps, label: string) => `gui/${deps.uid}/${label}`;

/** Whether launchd has `label` loaded (running or not). */
async function isLoaded(deps: AgentDeps, label: string): Promise<boolean> {
  return (await deps.exec('launchctl', ['print', service(deps, label)])).code === 0;
}

/** How long to wait for launchd to finish a bootout: it returns before the service is gone. */
const GONE_TRIES = 40;
const GONE_EVERY_MS = 250;

/** Waits (at most 10 s) until launchd no longer has `label`; false if it still does. */
async function untilGone(deps: AgentDeps, label: string): Promise<boolean> {
  for (let i = 0; i < GONE_TRIES; i++) {
    if (!(await isLoaded(deps, label))) return true;
    await deps.sleep(GONE_EVERY_MS);
  }
  return false;
}

/** Stops both LaunchAgents, and waits until launchd has really removed them. */
export async function stopAgents(deps: AgentDeps): Promise<void> {
  for (const [label] of AGENTS) await deps.exec('launchctl', ['bootout', service(deps, label)]);
  for (const [label] of AGENTS)
    if (!(await untilGone(deps, label)))
      deps.log(`launchd still has ${label} 10 s after stopping it; starting it again anyway.`);
}

const BOOTSTRAP_TRIES = 4;

/**
 * Loads one LaunchAgent (it starts now). `launchctl bootstrap` fails with "5: Input/output error"
 * while launchd still holds the service it booted out a moment ago (PEN-75's third update), so a
 * failure boots it out again, waits until it is gone and tries again, a few times.
 */
async function bootstrap(deps: AgentDeps, label: string): Promise<string | undefined> {
  let why = '';
  for (let attempt = 1; attempt <= BOOTSTRAP_TRIES; attempt++) {
    const r = await deps.exec('launchctl', [
      'bootstrap',
      `gui/${deps.uid}`,
      plistPath(deps.home, label),
    ]);
    if (r.code === 0) return undefined;
    why = r.stderr.trim() || `exit ${r.code}`;
    if (attempt === BOOTSTRAP_TRIES) break;
    deps.log(`launchctl bootstrap ${label} failed (${why}); trying again.`);
    await deps.exec('launchctl', ['bootout', service(deps, label)]);
    await untilGone(deps, label);
    await deps.sleep(1000 * attempt);
  }
  return `launchctl bootstrap ${label} failed ${BOOTSTRAP_TRIES} times: ${why}`;
}

/** Loads the updater when launchd doesn't have it (a factory installed before it). */
export async function ensureUpdater(deps: AgentDeps): Promise<string | undefined> {
  return (await isLoaded(deps, UPDATER_LABEL)) ? undefined : bootstrap(deps, UPDATER_LABEL);
}

/** Loads both LaunchAgents again, each even when the other failed; the errors name which. */
export async function startAgents(deps: AgentDeps): Promise<string[]> {
  const failed: string[] = [];
  for (const [label] of AGENTS) {
    const why = await bootstrap(deps, label);
    if (why) failed.push(why);
  }
  return failed;
}

/**
 * `factory:start`: starts both LaunchAgents, the daemon and the UI. One that `factory:stop` (or a
 * failed update) booted out is loaded again; one that is loaded but not running is kickstarted,
 * and one already running is left alone.
 */
export async function startFactory(deps: AgentDeps): Promise<number> {
  const failed: string[] = [];
  for (const [label, command] of ALL_AGENTS) {
    const name = command === 'ui' ? 'UI' : command;
    if (!existsSync(plistPath(deps.home, label))) {
      failed.push(`there is no ${plistPath(deps.home, label)}: run task factory:install`);
      continue;
    }
    if (await isLoaded(deps, label)) {
      const r = await deps.exec('launchctl', ['kickstart', service(deps, label)]);
      if (r.code !== 0) failed.push(`launchctl kickstart ${label} failed: ${r.stderr.trim()}`);
      else deps.log(`The ${name} is running.`);
      continue;
    }
    const why = await bootstrap(deps, label);
    if (why) failed.push(why);
    else deps.log(`Started the ${name}.`);
  }
  for (const why of failed) deps.log(why);
  return failed.length > 0 ? 1 : 0;
}
