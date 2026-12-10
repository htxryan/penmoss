/**
 * What an agent reads is as fresh as the remote (PEN-279). A note a call names that this copy
 * doesn't hold pulls the notebook once and tries again. A read_note with `asOf` (when Copy Agent
 * Reference saw the note change), whose note this copy lacks or holds older, pulls and tries
 * again for a few seconds: the user just wrote it. When the copy still hasn't caught up, the answer
 * says so and when the copy last pulled: the app that wrote the note may not have pushed it yet.
 * A reading call with `pull: true` pulls first: the agent's first call of a turn (A1784).
 */
import type { LocalToolOutcome } from './outcome';

/** How a host keeps one notebook's copy fresh: the local `penmoss mcp` (its clones). */
export interface Freshness {
  /** Pulls the notebook from its remote now (and pushes what is waiting); never throws. */
  pull(): Promise<void>;
  /** When this copy last synced with its remote, or null if never. */
  pulledAt(): Promise<number | null>;
}

/** How long a call waits for the copy to catch up, and how often it pulls meanwhile. */
const FRESH_WAIT_MS = 15_000;
const FRESH_EVERY_MS = 3_000;

/** Tools whose answer says when the copy last pulled (PEN-284). */
const SAYS_PULLED: ReadonlySet<string> = new Set(['search_notes', 'list_recent']);

const notFound = (outcome: LocalToolOutcome) =>
  'error' in outcome && outcome.error.includes('(not_found)');

/** The answer's note changed before `asOf`: this copy is behind the reference. */
function behind(outcome: LocalToolOutcome, asOf: number): boolean {
  if ('error' in outcome) return false;
  const updatedAt = outcome.data['updatedAt'];
  const at = typeof updatedAt === 'string' ? Date.parse(updatedAt) : Number.NaN;
  return Number.isFinite(at) && at < asOf;
}

const clock = (ms: number) => new Date(ms).toISOString().replace(/\.\d+Z$/, 'Z');

/** When the copy last pulled, in words an agent can pass on. */
export function pulledWords(at: number | null, now: number): string {
  if (at === null) return 'This copy has not pulled from its remote yet.';
  const ago = Math.max(0, Math.round((now - at) / 1000));
  return `This copy last pulled from its remote at ${clock(at)} (${ago} s ago).`;
}

export interface FreshOptions {
  readonly now?: () => number;
  readonly sleep?: (ms: number) => Promise<void>;
  readonly waitMs?: number;
  readonly everyMs?: number;
}

const pause = (ms: number) =>
  new Promise<void>((resolve) => {
    const timer = setTimeout(resolve, ms);
    timer.unref?.();
  });

/**
 * Runs a call (`once`), and again after pulling while it names a note this copy lacks, or
 * reads a note older than its `asOf`. Says so when the copy never caught up.
 */
export async function freshened(
  tool: string,
  args: Record<string, unknown>,
  once: () => Promise<LocalToolOutcome>,
  fresh: Freshness | null,
  options: FreshOptions = {},
): Promise<LocalToolOutcome> {
  const now = options.now ?? Date.now;
  const sleep = options.sleep ?? pause;
  // read_note's and a plugin kind's read_<kind>'s (PEN-335): only tools that take it get it.
  const asOfText = args['asOf'];
  const asOf = typeof asOfText === 'string' ? Date.parse(asOfText) : Number.NaN;
  const named = typeof args['id'] === 'string';
  const stale = (outcome: LocalToolOutcome) =>
    (named && notFound(outcome)) || (Number.isFinite(asOf) && behind(outcome, asOf));
  // The agent asked for the newest notes (A1784): pull before the call, once.
  if (fresh && args['pull'] === true) await fresh.pull();
  let outcome = await once();
  if (fresh && SAYS_PULLED.has(tool) && !('error' in outcome)) {
    const at = await fresh.pulledAt().catch(() => null);
    outcome = withData(outcome, { pulledAt: at === null ? null : new Date(at).toISOString() });
  }
  if (!stale(outcome)) return outcome;
  if (fresh && !Number.isFinite(asOf)) {
    // No reference to wait for: one pull, one more try.
    await fresh.pull();
    outcome = await once();
    if (!stale(outcome)) return outcome;
  } else if (fresh) {
    const deadline = now() + (options.waitMs ?? FRESH_WAIT_MS);
    for (;;) {
      await fresh.pull();
      outcome = await once();
      if (!stale(outcome)) return outcome;
      if (now() + (options.everyMs ?? FRESH_EVERY_MS) > deadline) break;
      await sleep(options.everyMs ?? FRESH_EVERY_MS);
    }
  }
  // A host without freshness (the relay syncs on every call) says nothing of when it pulled.
  const pulled = fresh ? pulledWords(await fresh.pulledAt().catch(() => null), now()) : '';
  if ('error' in outcome) {
    return {
      ...outcome,
      error: `${outcome.error}\n${pulled}${pulled ? ' ' : ''}A note written moments ago may not be pushed yet by the app that wrote it: ask the user to keep it open there until it syncs, then call again.`,
    };
  }
  return withData(outcome, {
    notice: `This copy of the note is older than the reference (asOf ${clock(asOf)}; this copy changed ${String(outcome.data['updatedAt'])}). ${pulled}${pulled ? ' ' : ''}The app that wrote it may not have pushed the newest edits yet: read it again shortly, or ask the user to keep it open there until it syncs.`,
  });
}

/** The outcome with more fields on its data, and on the metadata line of its text. */
function withData(outcome: LocalToolOutcome, more: Record<string, unknown>): LocalToolOutcome {
  if ('error' in outcome) return outcome;
  const data = { ...outcome.data, ...more };
  if (!outcome.text) return { ...outcome, data };
  const [meta, ...rest] = outcome.text;
  let first = meta;
  try {
    first = JSON.stringify({ ...(JSON.parse(meta ?? '{}') as object), ...more });
  } catch {
    // A text that isn't JSON metadata keeps its words.
  }
  return { ...outcome, data, text: [first ?? '', ...rest] };
}
