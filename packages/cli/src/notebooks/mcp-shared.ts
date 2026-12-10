/**
 * What the CLI's MCP server (mcp-notebooks.ts, over every notebook or `--notebook`'s one) and its
 * search by meaning (mcp-meaning.ts) share: their cadences, their options, their timers, and how
 * they serve, name a channel session and stop.
 */
import { clientName } from '@penmoss/git-notebook';
import type { ItemPreviewer } from '@penmoss/git-notebook/local';
import { hostname } from 'node:os';
import { basename, join } from 'node:path';
import type { MeaningIo, NotebookIo } from '../io';

/** How long a detached exit sync waits for the stopping server's lock (A847). */
export const DETACHED_SYNC_WAIT_S = 120;
/** A search without the lease embeds at most this long of the chunks the cache lacks (A1157). */
export const MCP_MEANING_BUDGET_MS = 300;
/** The holder indexes a slice at a time, so a query waits for one small batch at most (A1160). */
export const INDEX_SLICE_MS = 5_000;
/** How long after an agent's edit the holder indexes it. */
export const EDIT_INDEX_DELAY_MS = 1_000;
export const INDEX_EVERY_MS = 30_000;
/** How often an MCP server renews its notebook's claim on the vectors it uses (PEN-134). */
export const CLAIM_EVERY_MS = 10 * 60_000;

/** What `serveMcp` is given: the stdio and the signal, as `NotebookIo.serveMcp` takes them. */
export type McpIo = Parameters<NotebookIo['serveMcp']>[1];

export interface McpSessionOptions {
  /** Push this long after edits settle (A825), and pull this often. */
  readonly pushDelayMs?: number;
  readonly pullEveryMs?: number;
  /** `--channel`'s cadence (A1063): the head check (10 s) and the session's heartbeat (hourly). */
  readonly channelCheckMs?: number;
  readonly heartbeatMs?: number;
  readonly meaning?: MeaningIo;
  readonly indexEveryMs?: number;
  readonly leaseRetryMs?: number;
  readonly claimEveryMs?: number;
  /** The server's environment: Claude Code's `CLAUDE_CODE_SESSION_ID` names its session (PEN-152). */
  readonly env?: Readonly<Record<string, string | undefined>>;
  /**
   * The app's folder of its own plugins (`<folder>/agent-view.html`…), where the CLI is the Mac
   * app's: their larger files for agents (a block's view in the chat, PEN-296 T5).
   */
  readonly shippedPlugins?: string;
  /** The Mac app's binary runs a page out of sight (PEN-335): `preview_page`. */
  readonly previewPage?: ItemPreviewer;
}
/** Push this long after edits settle (A825), unless a channel pushes at once. */
export const PUSH_DELAY_MS = 60_000;
/** Pull other writers' changes this often. */
export const PULL_EVERY_MS = 120_000;
/** How long a call waits for a notebook another process holds. */
export const LOCK_WAIT_MS = 30_000;

export const errorMessage = (error: unknown) =>
  error instanceof Error ? error.message : String(error);

/** Timers by name: setting one replaces the last of that name, and `clear` stops them all. */
export class Timers {
  private readonly timers = new Map<string, { stop(): void }>();

  later(name: string, ms: number, run: () => void, unref = false): void {
    this.cancel(name);
    const timer = setTimeout(run, ms);
    if (unref) timer.unref?.();
    this.timers.set(name, { stop: () => clearTimeout(timer) });
  }

  every(name: string, ms: number, run: () => void, unref = false): void {
    this.cancel(name);
    const timer = setInterval(run, ms);
    if (unref) timer.unref?.();
    this.timers.set(name, { stop: () => clearInterval(timer) });
  }

  cancel(name: string): void {
    this.timers.get(name)?.stop();
    this.timers.delete(name);
  }

  clear(): void {
    for (const timer of this.timers.values()) timer.stop();
    this.timers.clear();
  }
}

/**
 * A channel session as every notebook lists it (A1060, PEN-157): named `--name` or `<host>:<cwd>`,
 * and labelled by its client (once it says who it is), then `--name` or the folder.
 */
export function channelIdentity(
  name: string | undefined,
  client: { readonly name?: unknown; readonly title?: unknown } | null,
): { readonly name: string; readonly label: string; readonly host: string } {
  const cwd = process.cwd();
  return {
    name: name ?? `${hostname()}:${cwd}`,
    label: `${clientName(client)} · ${name ?? (basename(cwd) || cwd)}`,
    host: hostname(),
  };
}

/**
 * Answers the client's JSON-RPC lines until stdin closes or a signal stops the server, then runs
 * `done`. A signal waits for the call in hand: its reply, and its edit marked pending. Returns how
 * the server stopped, for the log.
 */
export async function serveLines(
  io: McpIo,
  server: { line(text: string): Promise<string | null> },
  done: () => Promise<void> | void,
): Promise<string> {
  // Set by the signal's callback, so not narrowed to its first value.
  let stoppedBy = null as string | null;
  const stop = io.stopped?.then((signal) => {
    stoppedBy = signal;
    return null;
  });
  const lines = io.lines[Symbol.asyncIterator]();
  try {
    for (;;) {
      const next = await (stop ? Promise.race([lines.next(), stop]) : lines.next());
      if (next === null || next.done) break;
      const reply = await server.line(next.value);
      if (reply !== null) io.write(reply);
    }
  } finally {
    if (stoppedBy !== null) void lines.return?.();
    await done();
  }
  return stoppedBy !== null ? `stopped by ${stoppedBy}` : 'stdin closed';
}

/**
 * On exit, what is left goes (A825, A847): an agent's client stops its server (stdin closed,
 * SIGINT, SIGTERM) and kills it moments later, too soon to push, so a detached `penmoss notebook
 * sync` of the notebook does it once this process lets go of the lock or dies holding it. False
 * where nothing can be detached: the server pushes itself.
 */
export function detachSync(
  io: McpIo,
  clone: string,
  notebook: string,
  shown: string,
  how: string,
): boolean {
  const log = join(clone, 'detached-sync.log');
  if (!io.detach?.(['notebook', 'sync', notebook, '--wait', String(DETACHED_SYNC_WAIT_S)], log)) {
    return false;
  }
  io.log(`penmoss: ${how}: syncing ${shown} in the background (log: ${log})`);
  return true;
}
