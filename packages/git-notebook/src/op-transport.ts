/**
 * A transport whose calls run somewhere else (A853, PEN-198): the page's engine names each call
 * (`fetch`, `read`, `commit`, …) with plain arguments, and a host that holds the keys runs it on
 * a real transport. The Mac's main process runs them on system git; the relay runs them on
 * GitHub's API for a browser. Both ends live here, so every host checks the same arguments.
 *
 * - `OpTransport`: the engine's side, over any `call(op, args)`.
 * - `runTransportOp`: the host's side, checking each argument before the call (A855).
 */
import {
  GitRefused,
  GitTransportError,
  refusalError,
  type CommitInfo,
  type DirSnapshots,
  type GitTransport,
  type PushOutcome,
} from './transport';

/**
 * The calls a page's engine makes: every `GitTransport` method but `remoteHead`, which only the
 * CLI's sync asks, and `reportTo`, which is the page's own. A method added to GitTransport fails to compile here until it is listed.
 */
const TRANSPORT_OPS = [
  'fetch',
  'list',
  'sizes',
  'changed',
  'changedFiles',
  'read',
  'commit',
  'push',
  'log',
  'readDir',
  'maintain',
] as const satisfies readonly TransportMethod[];
export type TransportOp = (typeof TRANSPORT_OPS)[number];
type TransportMethod = Exclude<
  keyof GitTransport,
  'root' | 'remoteHead' | 'wholeReads' | 'reportTo'
>;
const EVERY_METHOD_LISTED: Exclude<TransportMethod, TransportOp> extends never ? true : never =
  true;
void EVERY_METHOD_LISTED;

/**
 * The one call a relay answers with a stream, not over the wire: a commit's tarball, `[commit]`
 * (`ArchiveTransport`). Its answer has this type; a refusal is the wire's, as any call's.
 */
export const ARCHIVE_OP = 'archive';
export const ARCHIVE_TYPE = 'application/gzip';

export const isTransportOp = (op: unknown): op is TransportOp =>
  typeof op === 'string' && (TRANSPORT_OPS as readonly string[]).includes(op);

/** How a host answers a call: its value, or the refusal (git's own code, or the host's). */
export type OpAnswer<T = unknown> =
  | { readonly ok: true; readonly value: T }
  | {
      readonly ok: false;
      readonly error: {
        readonly code: string;
        readonly message: string;
        readonly hostMessage?: string;
      };
    };

/** Runs one call at the host; null when the host can't be reached from here. */
export type OpCall = (op: TransportOp, args: readonly unknown[]) => Promise<OpAnswer | null>;

/** The engine's transport over a host's calls. */
export class OpTransport implements GitTransport {
  constructor(
    private readonly run: OpCall,
    /** `docs/notes/` (with the slash) or ''. */
    readonly root: string,
  ) {}

  private async call<T>(op: TransportOp, ...args: unknown[]): Promise<T> {
    const answer = await this.run(op, args);
    if (!answer) throw new GitRefused('unavailable', 'This window cannot reach git.');
    // git's own refusal as a GitTransportError (A824), the host's checks' as GitRefused.
    if (!answer.ok) {
      throw refusalError(answer.error.code, answer.error.message, answer.error.hostMessage);
    }
    return answer.value as T;
  }

  fetch(): Promise<string | null> {
    return this.call('fetch');
  }

  async list(head: string): Promise<ReadonlyMap<string, string>> {
    return new Map(await this.call<Array<[string, string]>>('list', head));
  }

  async sizes(head: string, paths: readonly string[]): Promise<ReadonlyMap<string, number>> {
    return new Map(await this.call<Array<[string, number]>>('sizes', head, [...paths]));
  }

  changed(from: string, to: string): Promise<readonly string[] | null> {
    return this.call('changed', from, to);
  }

  async changedFiles(from: string, to: string): Promise<ReadonlyMap<string, string | null> | null> {
    const pairs = await this.call<Array<[string, string | null]> | null>('changedFiles', from, to);
    return pairs && new Map(pairs);
  }

  async read(head: string, paths: readonly string[]): Promise<ReadonlyMap<string, Uint8Array>> {
    const pairs = await this.call<Array<[string, Uint8Array]>>('read', head, [...paths]);
    return new Map(pairs.map(([path, bytes]) => [path, new Uint8Array(bytes)]));
  }

  commit(
    head: string | null,
    changes: ReadonlyMap<string, Uint8Array | null>,
    message: string,
  ): Promise<string | null> {
    return this.call('commit', head, [...changes], message);
  }

  push(commit: string): Promise<PushOutcome> {
    return this.call('push', commit);
  }

  log(
    options: { readonly paths?: readonly string[]; readonly limit?: number } = {},
  ): Promise<CommitInfo[]> {
    return this.call('log', {
      ...(options.paths ? { paths: [...options.paths] } : {}),
      ...(options.limit !== undefined ? { limit: options.limit } : {}),
    });
  }

  /** History's reads (Ryan's review of #192): one call for the note's directory at many commits. */
  async readDir(commits: readonly string[], dir: string): Promise<DirSnapshots> {
    const answer = await this.call<{
      files: Array<[string, Array<[string, string]>]>;
      blobs: Array<[string, Uint8Array]>;
    }>('readDir', [...commits], dir);
    return {
      files: new Map(answer.files.map(([commit, listed]) => [commit, new Map(listed)])),
      blobs: new Map(answer.blobs.map(([id, bytes]) => [id, new Uint8Array(bytes)])),
    };
  }

  async maintain(): Promise<void> {
    await this.call('maintain');
  }
}

/** What a host adds around the calls it runs (the Mac's Delete-for-good checks, A855). */
export interface OpHooks {
  afterFetch?(head: string | null): Promise<void> | void;
  /** Before a commit is made: may refuse it by throwing. */
  beforeCommit?(
    head: string | null,
    changes: ReadonlyMap<string, Uint8Array | null>,
    message: string,
  ): unknown;
  afterCommit?(commit: string | null, before: unknown): Promise<void> | void;
  afterPush?(commit: string, outcome: PushOutcome): Promise<void> | void;
  /**
   * A push the host refused: true when the host fixed what it refused (GH007: the notebook now
   * commits as the account's no-reply address, PEN-399), so the push answers `rejected` and the
   * engine builds its commit again, now with that author, and pushes it in the same sync.
   */
  pushRefused?(error: unknown): Promise<boolean>;
}

/** A commit id a page sent, or a refusal. */
export const commitId = (value: unknown): string => {
  if (typeof value !== 'string' || !/^[0-9a-f]{40}([0-9a-f]{24})?$/.test(value)) {
    throw new GitTransportError('git', 'Not a commit id.');
  }
  return value;
};

const pathList = (value: unknown): string[] => {
  if (!Array.isArray(value) || value.length > 100_000) {
    throw new GitTransportError('git', 'Not a list of paths.');
  }
  return value.map((path) => {
    if (typeof path !== 'string' || path.length > 4096) {
      throw new GitTransportError('git', 'Not a path.');
    }
    return path;
  });
};

/**
 * One call a page asked for, on `transport`, every argument checked first: the value to send
 * back, Maps as arrays of pairs. Throws the transport's error, or a GitTransportError for an
 * argument that isn't what the call takes.
 */
export async function runTransportOp(
  transport: GitTransport,
  op: TransportOp,
  args: readonly unknown[],
  hooks: OpHooks = {},
): Promise<unknown> {
  switch (op) {
    case 'fetch': {
      const head = await transport.fetch();
      await hooks.afterFetch?.(head);
      return head;
    }
    case 'list':
      return [...(await transport.list(commitId(args[0])))];
    case 'sizes': {
      const [head, paths] = [commitId(args[0]), pathList(args[1])];
      if (transport.sizes) return [...(await transport.sizes(head, paths))];
      // Without sizes, every path is small enough to read (the host has no cheaper answer).
      return [];
    }
    case 'changed':
      return transport.changed(commitId(args[0]), commitId(args[1]));
    case 'changedFiles': {
      const [from, to] = [commitId(args[0]), commitId(args[1])];
      const files = await transport.changedFiles?.(from, to);
      return files ? [...files] : null;
    }
    case 'read':
      return [...(await transport.read(commitId(args[0]), pathList(args[1])))];
    case 'commit': {
      const head = args[0] === null ? null : commitId(args[0]);
      const raw = args[1];
      if (!Array.isArray(raw)) throw new GitTransportError('git', 'Not a list of changes.');
      const changes = new Map<string, Uint8Array | null>();
      for (const item of raw as unknown[]) {
        if (!Array.isArray(item)) throw new GitTransportError('git', 'Not a change.');
        const [path, bytes] = item as unknown[];
        if (typeof path !== 'string') throw new GitTransportError('git', 'Not a change.');
        if (bytes !== null && !(bytes instanceof Uint8Array)) {
          throw new GitTransportError('git', 'Not file bytes.');
        }
        changes.set(path, bytes);
      }
      const message = typeof args[2] === 'string' ? args[2].slice(0, 10_000) : 'Penmoss';
      const before = await hooks.beforeCommit?.(head, changes, message);
      const commit = await transport.commit(head, changes, message);
      await hooks.afterCommit?.(commit, before);
      return commit;
    }
    case 'push': {
      const commit = commitId(args[0]);
      let pushed: PushOutcome;
      try {
        pushed = await transport.push(commit);
      } catch (error) {
        if (hooks.pushRefused && (await hooks.pushRefused(error).catch(() => false))) {
          return 'rejected';
        }
        throw error;
      }
      await hooks.afterPush?.(commit, pushed);
      return pushed;
    }
    case 'log': {
      const options = (typeof args[0] === 'object' && args[0] !== null ? args[0] : {}) as {
        paths?: unknown;
        limit?: unknown;
      };
      return transport.log({
        ...(options.paths !== undefined ? { paths: pathList(options.paths) } : {}),
        ...(typeof options.limit === 'number' &&
        Number.isInteger(options.limit) &&
        options.limit > 0
          ? { limit: Math.min(options.limit, 10_000) }
          : {}),
      });
    }
    case 'readDir': {
      // History's reads: a note's directory at many commits (Ryan's review of #192). The
      // transport refuses a directory outside the notebook.
      if (!Array.isArray(args[0]) || args[0].length > 2_000) {
        throw new GitTransportError('git', 'Not a list of commits.');
      }
      const commits = args[0].map(commitId);
      const [dir] = pathList([args[1]]);
      if (!transport.readDir) throw new GitTransportError('git', 'This host can’t read History.');
      const read = await transport.readDir(commits, dir!);
      return {
        files: [...read.files].map(([commit, listed]) => [commit, [...listed]]),
        blobs: [...read.blobs],
      };
    }
    case 'maintain':
      await transport.maintain?.();
      return null;
  }
}

/** An error from a call, as a host sends it back. */
export function opRefusal(error: unknown): {
  code: string;
  message: string;
  hostMessage?: string;
} {
  if (error instanceof GitTransportError || error instanceof GitRefused) {
    return {
      code: error.code,
      message: error.message,
      ...(error.hostMessage ? { hostMessage: error.hostMessage } : {}),
    };
  }
  return { code: 'git', message: error instanceof Error ? error.message : String(error) };
}
