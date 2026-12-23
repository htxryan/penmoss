/**
 * A git notebook over GitHub's REST API (T55, D48): what the relay uses where there is no git to
 * run (a Cloudflare Worker). Every `GitTransport` call maps onto the Git Data API: a ref for
 * `fetch`, a recursive tree for `list` and `sizes`, blobs for `read`, a new tree and commit for
 * `commit`, and a ref update without force for `push`. GitHub refuses a non-fast-forward, which is
 * exactly `rejected`, and the engine fetches and builds again (A822).
 *
 * Platform-free: only `fetch`, web streams, `atob` and `btoa`. Blobs are content-addressed, so
 * what one call read is kept by id for the next.
 *
 * A read of many files at once (a first sync) takes them from one tarball of the commit, not one
 * call per file, so a notebook of a thousand notes costs a few calls, not a thousand (PEN-196).
 * Each file is checked against its blob id, and any the tarball lacks are read one by one.
 */
import {
  GITHUB_API,
  githubCall,
  githubRefusal,
  type GitHubRefusal,
} from '@penmoss/core/github-rest';
import { gitBlobSha } from '@penmoss/core/mirror';
import { ARCHIVE_AT, wantsArchive } from './archive-transport';
import { readTar } from './tarball';
import {
  GitTransportError,
  type CommitInfo,
  type DirSnapshots,
  type GitErrorCode,
  type GitTransport,
  type PushOutcome,
} from './transport';

interface GitHubAuthor {
  readonly name: string;
  readonly email: string;
}

export interface GitHubTransportOptions {
  /** `owner/name` of the notes repository. */
  readonly repository: string;
  readonly branch: string;
  /** The notebook's directory in the repository: '' or `docs/notes/`. */
  readonly root: string;
  /** A token that can read and write the repository's contents (asked before every call). */
  readonly token: () => Promise<string>;
  /** Who commits: asked before each commit. */
  readonly author: GitHubAuthor | (() => Promise<GitHubAuthor>);
  /** The API's origin (default `https://api.github.com`; tests point it at a fake). */
  readonly api?: string;
  /** The fetch to call (default the global one; tests pass a fake GitHub). */
  readonly fetch?: typeof fetch;
  /** Blob reads at once (default 8). */
  readonly concurrency?: number;
  readonly clock?: () => number;
  /** How long to wait before each retry of a call GitHub failed (default 0.5 s, then 2 s). */
  readonly retryMs?: readonly number[];
}

/**
 * Calls safe to make again when GitHub fails them (5xx, or no answer): reads, and the writes it
 * keys by their content (a blob, tree or commit made twice is the same object). A ref update is
 * never repeated: a sync tries it again.
 */
const RETRIED = /^(GET |POST \/git\/(blobs|trees|commits)$)/;
const RETRY_MS = [500, 2000];

/** A read of at least this many files not yet held may take them from the commit's tarball. */
export const TARBALL_AT = ARCHIVE_AT;
/** From a tarball, files no one asked for yet are kept up to this size each, and this much in all. */
const TARBALL_SPARE_FILE = 1024 * 1024;
const TARBALL_SPARE_BYTES = 32 * 1024 * 1024;

/** GitHub's compare lists at most this many files; at it, the list may be cut short. */
export const COMPARE_FILE_LIMIT = 300;
/** Commits one `log` call reads at most when it is given no limit. */
const LOG_MAX_COMMITS = 1000;
const PAGE = 100;

interface TreeEntry {
  readonly path: string;
  readonly type: string;
  readonly sha: string;
  readonly size?: number;
}

interface Listed {
  readonly head: string;
  readonly tree: string;
  /** Every blob under `root`: path → id and size. */
  readonly files: ReadonlyMap<string, { readonly sha: string; readonly size: number }>;
}

import { fromBase64, toBase64 } from '@penmoss/core/base64';

export { fromBase64, toBase64 };

const encodePath = (path: string) => path.split('/').map(encodeURIComponent).join('/');

export class GitHubTransport implements GitTransport {
  readonly root: string;
  readonly wholeReads = true;
  private readonly api: string;
  private readonly call: typeof fetch;
  private readonly blobs = new Map<string, Uint8Array>();
  private listed: Listed | null = null;
  /** GitHub couldn't list a commit: too many files for one answer, so it isn't asked again. */
  private unlisted = false;
  private readonly trees = new Map<string, string>();
  /** Commits whose tarball has been read, or tried: never twice. */
  private readonly tarred = new Set<string>();
  readonly stats = { requests: 0, blobReads: 0, tarballs: 0 };

  constructor(private readonly options: GitHubTransportOptions) {
    if (!/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(options.repository)) {
      throw new GitTransportError('not_found', `Not a GitHub repository: ${options.repository}`);
    }
    if (options.root && !options.root.endsWith('/')) {
      throw new GitTransportError('git', `A notebook directory ends with /: ${options.root}`);
    }
    this.root = options.root;
    this.api = (options.api ?? GITHUB_API).replace(/\/$/, '');
    this.call = options.fetch ?? ((input, init) => fetch(input, init));
  }

  private get repo(): string {
    return `${this.api}/repos/${this.options.repository}`;
  }

  /** One API call: the response when its status is in `ok`, else a typed error. */
  private async request(
    path: string,
    init: { method?: string; body?: unknown; accept?: string } = {},
    ok: readonly number[] = [200, 201],
  ): Promise<Response> {
    const call = `${init.method ?? 'GET'} ${path.split('?')[0]}`;
    const waits = RETRIED.test(call) ? (this.options.retryMs ?? RETRY_MS) : [];
    let answer: Awaited<ReturnType<typeof githubCall<Response>>>;
    for (let attempt = 0; ; attempt++) {
      const token = await this.options.token();
      this.stats.requests++;
      answer = await githubCall(
        this.call,
        path.startsWith('http') ? path : `${this.repo}${path}`,
        { userAgent: 'penmoss-relay', token, ...init },
        (status) => ok.includes(status),
      );
      // GitHub fails a write now and then (its 500 page): once more, after a moment.
      const failed =
        answer.kind === 'unreached' || (answer.kind === 'refused' && answer.refusal.status >= 500);
      const wait = waits[attempt];
      if (!failed || wait === undefined) break;
      await new Promise((done) => setTimeout(done, wait));
    }
    if (answer.kind === 'answered') return answer.response;
    if (answer.kind === 'unreached') {
      const error = answer.error;
      throw new GitTransportError(
        'network',
        `GitHub could not be reached: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
    // Which call, so a refusal mid-commit says whether a blob, the tree or the commit failed.
    throw this.failure(answer.refusal, call);
  }

  private failure(refusal: GitHubRefusal, call: string): GitTransportError {
    const { status, message: said, limited, reset } = refusal;
    if (limited) return new GitTransportError('network', limitWords(reset ?? 0, this.now()), said);
    let code: GitErrorCode = 'git';
    if (status === 401) code = 'auth';
    else if (status === 403) code = 'auth';
    else if (status === 404) code = 'not_found';
    else if (status >= 500) code = 'network';
    else if (/protected branch/i.test(said)) code = 'protected';
    else if (/rule|secret/i.test(said)) code = 'rules';
    // A 5xx is often GitHub's HTML error page: its status says enough.
    const words = /^\s*</.test(said) ? '' : said;
    return new GitTransportError(
      code,
      `GitHub answered ${status} to ${call}${words ? `: ${words}` : '.'}`,
      words || undefined,
    );
  }

  private now(): number {
    return (this.options.clock ?? Date.now)();
  }

  private async json<T>(path: string): Promise<T> {
    return (await (await this.request(path)).json()) as T;
  }

  async fetch(): Promise<string | null> {
    // 409: the repository has no commits yet. 404: no such branch (or no access: the next call
    // that needs the repository says which).
    const response = await this.request(
      `/git/ref/heads/${encodePath(this.options.branch)}`,
      {},
      [200, 404, 409],
    );
    if (response.status !== 200) {
      await response.body?.cancel();
      // The repository itself must be there: a 404 for it is `not_found`, thrown here.
      if (response.status === 404) await (await this.request('')).body?.cancel();
      return null;
    }
    const ref = (await response.json()) as { object?: { sha?: unknown } };
    return typeof ref.object?.sha === 'string' ? ref.object.sha : null;
  }

  private async treeOf(commit: string): Promise<string> {
    const known = this.trees.get(commit);
    if (known) return known;
    const data = await this.json<{ tree: { sha: string } }>(`/git/commits/${commit}`);
    this.trees.set(commit, data.tree.sha);
    return data.tree.sha;
  }

  private async listing(head: string): Promise<Listed> {
    if (this.listed?.head === head) return this.listed;
    if (this.unlisted) throw tooManyFiles();
    const tree = await this.treeOf(head);
    const data = await this.json<{ tree: TreeEntry[]; truncated?: boolean }>(
      `/git/trees/${tree}?recursive=1`,
    );
    if (data.truncated) {
      this.unlisted = true;
      throw tooManyFiles();
    }
    const files = new Map<string, { sha: string; size: number }>();
    for (const entry of data.tree) {
      if (entry.type === 'blob' && entry.path.startsWith(this.root)) {
        files.set(entry.path, { sha: entry.sha, size: entry.size ?? 0 });
      }
    }
    this.listed = { head, tree, files };
    return this.listed;
  }

  /** `listing`, or null for a commit of too many files. */
  private async listingIfAny(head: string): Promise<Listed | null> {
    try {
      return await this.listing(head);
    } catch (error) {
      if (error instanceof GitTransportError && error.code === 'unlisted') return null;
      throw error;
    }
  }

  async list(head: string): Promise<ReadonlyMap<string, string>> {
    const { files } = await this.listing(head);
    return new Map([...files].map(([path, file]) => [path, file.sha]));
  }

  async sizes(head: string, paths: readonly string[]): Promise<ReadonlyMap<string, number>> {
    const { files } = await this.listing(head);
    const out = new Map<string, number>();
    for (const path of paths) {
      const file = files.get(path);
      if (file) out.set(path, file.size);
    }
    return out;
  }

  async changed(from: string, to: string): Promise<readonly string[] | null> {
    const files = await this.changedFiles(from, to);
    return files && [...files.keys()].sort();
  }

  async changedFiles(from: string, to: string): Promise<ReadonlyMap<string, string | null> | null> {
    const response = await this.request(
      `/compare/${from}...${to}?per_page=${PAGE}`,
      {},
      [200, 404],
    );
    if (response.status === 404) {
      await response.body?.cancel();
      return null;
    }
    const data = (await response.json()) as {
      status?: string;
      files?: { filename: string; previous_filename?: string; status?: string; sha?: string }[];
    };
    // Only a straight line from `from` to `to` lists the right files; a list GitHub may have cut
    // short is not trusted either. Null makes the engine compare the trees itself.
    if (data.status !== 'ahead' && data.status !== 'identical') return null;
    const files = data.files ?? [];
    if (files.length >= COMPARE_FILE_LIMIT) return null;
    const out = new Map<string, string | null>();
    const set = (path: string, id: string | null) => {
      if (path.startsWith(this.root)) out.set(path, id);
    };
    // The old names first: a file may have taken one of them in the same change.
    for (const file of files) {
      if (file.status === 'renamed' && file.previous_filename) set(file.previous_filename, null);
    }
    for (const file of files) {
      const gone = file.status === 'removed';
      if (!gone && !file.sha) return null;
      set(file.filename, gone ? null : file.sha!);
    }
    return out;
  }

  private async blob(sha: string): Promise<Uint8Array> {
    const held = this.blobs.get(sha);
    if (held) return held;
    this.stats.blobReads++;
    const data = await this.json<{ content: string; encoding: string }>(`/git/blobs/${sha}`);
    const bytes =
      data.encoding === 'base64'
        ? fromBase64(data.content)
        : new TextEncoder().encode(data.content);
    this.blobs.set(sha, bytes);
    return bytes;
  }

  /** A file at a commit GitHub couldn't list, by its path; null where there is none. */
  private async fileAt(head: string, path: string): Promise<Uint8Array | null> {
    if (!path.startsWith(this.root) || path.split('/').includes('..')) return null;
    const response = await this.request(
      `/contents/${encodePath(path)}?ref=${head}`,
      { accept: 'application/vnd.github.raw+json' },
      [200, 404],
    );
    if (response.status === 404) {
      await response.body?.cancel();
      return null;
    }
    return new Uint8Array(await response.arrayBuffer());
  }

  /** The tarball of `head`, gzipped, for a page to read (`ArchiveTransport`): it isn't held here. */
  async archive(head: string): Promise<ReadableStream<Uint8Array>> {
    const { body } = await this.request(`/tarball/${head}`);
    if (!body) throw new GitTransportError('network', 'GitHub sent an empty download.');
    return body;
  }

  async read(head: string, paths: readonly string[]): Promise<ReadonlyMap<string, Uint8Array>> {
    const listed = await this.listingIfAny(head);
    if (!listed) {
      const out = new Map<string, Uint8Array>();
      await this.eachOf(paths, async (path) => {
        const bytes = await this.fileAt(head, path);
        if (bytes) out.set(path, bytes);
      });
      return out;
    }
    const { files } = listed;
    const wanted = paths.flatMap((path) => {
      const file = files.get(path);
      return file ? [[path, file.sha] as const] : [];
    });
    const unheld = wanted.filter(([, sha]) => !this.blobs.has(sha));
    if (wantsArchive(unheld.length, files.size) && !this.tarred.has(head)) {
      await this.tarball(head, files, new Set(unheld.map(([path]) => path)));
    }
    const out = new Map<string, Uint8Array>();
    await this.eachOf(wanted, async ([path, sha]) => {
      out.set(path, await this.blob(sha));
    });
    return out;
  }

  /** Runs `work` on each item, a few at a time. */
  private async eachOf<T>(items: readonly T[], work: (item: T) => Promise<void>): Promise<void> {
    let next = 0;
    const worker = async () => {
      while (next < items.length) await work(items[next++]!);
    };
    await Promise.all(
      Array.from({ length: Math.min(this.options.concurrency ?? 8, items.length) }, worker),
    );
  }

  /**
   * History's reads (PEN-198): the files directly in `dir` at each commit, from the contents API
   * (one call per commit, never a whole tree), and each blob once, however many commits share it.
   */
  async readDir(commits: readonly string[], dir: string): Promise<DirSnapshots> {
    if (!dir.endsWith('/') || !dir.startsWith(this.root) || dir.split('/').includes('..')) {
      throw new GitTransportError('git', `Not a directory of this notebook: ${dir}`);
    }
    const files = new Map<string, Map<string, string>>();
    const wanted = new Set<string>();
    let next = 0;
    const lister = async () => {
      while (next < commits.length) {
        const commit = commits[next++]!;
        const response = await this.request(
          `/contents/${encodePath(dir.slice(0, -1))}?ref=${commit}`,
          {},
          [200, 404],
        );
        const listed = new Map<string, string>();
        if (response.status === 200) {
          const entries = (await response.json()) as unknown;
          for (const entry of Array.isArray(entries)
            ? (entries as { type?: string; path?: string; sha?: string }[])
            : []) {
            if (entry.type === 'file' && entry.path && entry.sha) {
              listed.set(entry.path, entry.sha);
              wanted.add(entry.sha);
            }
          }
        } else {
          await response.body?.cancel();
        }
        files.set(commit, listed);
      }
    };
    const width = this.options.concurrency ?? 8;
    await Promise.all(Array.from({ length: Math.min(width, commits.length) }, lister));
    const blobs = new Map<string, Uint8Array>();
    const ids = [...wanted];
    next = 0;
    const reader = async () => {
      while (next < ids.length) {
        const sha = ids[next++]!;
        blobs.set(sha, await this.blob(sha));
      }
    };
    await Promise.all(Array.from({ length: Math.min(width, ids.length) }, reader));
    return { files, blobs };
  }

  /**
   * Holds the files of `head`'s tarball (PEN-196): every one `asked` for, and others under the
   * notebook's directory while they fit, so the reads that follow need no call. A file is kept only
   * when its bytes are its blob, so an export filter or a missing file costs only its own call. A
   * tarball GitHub won't give, or can't be read, leaves every file to be read one by one; a rate
   * limit or a refusal is thrown, as the one-by-one reads would meet it too.
   */
  private async tarball(
    head: string,
    files: Listed['files'],
    asked: ReadonlySet<string>,
  ): Promise<void> {
    this.tarred.add(head);
    let spare = TARBALL_SPARE_BYTES;
    let got: Map<string, Uint8Array>;
    try {
      const response = await this.request(`/tarball/${head}`);
      if (!response.body) return;
      const tar = response.body.pipeThrough(
        new DecompressionStream('gzip'),
      ) as ReadableStream<Uint8Array>;
      got = await readTar(
        tar,
        ({ path, size }) => {
          const file = files.get(path);
          if (!file || file.size !== size || this.blobs.has(file.sha)) return false;
          if (asked.has(path)) return true;
          if (size > TARBALL_SPARE_FILE || size > spare) return false;
          spare -= size;
          return true;
        },
        // GitHub's tarball holds the repository in one folder, `owner-repo-sha/`.
        { strip: 1 },
      );
    } catch (error) {
      if (
        error instanceof GitTransportError &&
        (error.code === 'network' || error.code === 'auth')
      ) {
        throw error;
      }
      return;
    }
    this.stats.tarballs++;
    for (const [path, bytes] of got) {
      const sha = files.get(path)!.sha;
      if ((await gitBlobSha(bytes)) === sha) this.blobs.set(sha, bytes);
    }
  }

  private async hasFile(head: string, path: string): Promise<boolean> {
    const response = await this.request(
      `/contents/${encodePath(path)}?ref=${head}`,
      { accept: 'application/vnd.github.raw+json' },
      [200, 404],
    );
    await response.body?.cancel();
    return response.status === 200;
  }

  async commit(
    head: string | null,
    changes: ReadonlyMap<string, Uint8Array | null>,
    message: string,
  ): Promise<string | null> {
    for (const path of changes.keys()) {
      if (!path.startsWith(this.root) || path.split('/').some((p) => p === '..' || p === '')) {
        throw new GitTransportError(
          'git',
          `Refusing to write outside ${this.root || '/'}: ${path}`,
        );
      }
    }
    // The tree it builds on; its files too, unless they are too many to list.
    const base = head ? await this.treeOf(head) : null;
    const before = head ? await this.listingIfAny(head) : null;
    const isThere = async (path: string) =>
      before ? before.files.has(path) : head !== null && (await this.hasFile(head, path));
    const entries: { path: string; mode: string; type: string; sha: string | null }[] = [];
    for (const [path, bytes] of changes) {
      if (bytes === null) {
        // Removing a path the tree does not have is refused by GitHub: nothing to do.
        if (await isThere(path)) entries.push({ path, mode: '100644', type: 'blob', sha: null });
        continue;
      }
      const made = (await (
        await this.request('/git/blobs', {
          method: 'POST',
          body: { content: toBase64(bytes), encoding: 'base64' },
        }).catch((error: unknown) => {
          // Which file GitHub wouldn't take.
          if (!(error instanceof GitTransportError)) throw error;
          throw new GitTransportError(error.code, `${error.message} (${path})`, error.hostMessage);
        })
      ).json()) as { sha: string };
      this.blobs.set(made.sha, bytes.slice());
      if (before?.files.get(path)?.sha === made.sha) continue;
      entries.push({ path, mode: '100644', type: 'blob', sha: made.sha });
    }
    if (head && entries.length === 0) return null;
    const tree = (await (
      await this.request('/git/trees', {
        method: 'POST',
        body: { ...(base ? { base_tree: base } : {}), tree: entries },
      })
    ).json()) as { sha: string };
    if (tree.sha === base) return null;
    const author =
      typeof this.options.author === 'function' ? await this.options.author() : this.options.author;
    const commit = (await (
      await this.request('/git/commits', {
        method: 'POST',
        body: {
          message,
          tree: tree.sha,
          parents: head ? [head] : [],
          author: {
            name: author.name,
            email: author.email,
            date: new Date(this.now()).toISOString(),
          },
        },
      })
    ).json()) as { sha: string };
    this.trees.set(commit.sha, tree.sha);
    return commit.sha;
  }

  async push(commit: string): Promise<PushOutcome> {
    const branch = encodePath(this.options.branch);
    const update = await this.request(
      `/git/refs/heads/${branch}`,
      { method: 'PATCH', body: { sha: commit, force: false } },
      [200, 422],
    );
    if (update.status === 200) {
      await update.body?.cancel();
      return 'pushed';
    }
    const refusal = this.failure(await githubRefusal(update), 'PATCH /git/refs');
    if (/fast.?forward/i.test(refusal.message)) return 'rejected';
    if (!/reference does not exist|not found/i.test(refusal.message)) throw refusal;
    // A new branch: make it, unless someone else made it first.
    const made = await this.request(
      '/git/refs',
      { method: 'POST', body: { ref: `refs/heads/${this.options.branch}`, sha: commit } },
      [201, 422],
    );
    if (made.status === 201) {
      await made.body?.cancel();
      return 'pushed';
    }
    const exists = this.failure(await githubRefusal(made), 'POST /git/refs');
    if (/already exists/i.test(exists.message)) return 'rejected';
    throw exists;
  }

  async log(
    options: { readonly paths?: readonly string[]; readonly limit?: number } = {},
  ): Promise<CommitInfo[]> {
    const head = await this.fetch();
    if (!head) return [];
    const limit = options.limit ?? LOG_MAX_COMMITS;
    const paths = options.paths ?? (this.root ? [this.root.slice(0, -1)] : [undefined]);
    const seen = new Map<string, CommitInfo>();
    for (const path of paths) {
      for (let page = 1; (page - 1) * PAGE < limit; page++) {
        const query = new URLSearchParams({
          sha: head,
          per_page: String(Math.min(PAGE, limit)),
          page: String(page),
        });
        // A folder without its slash: GitHub matches `path` as a file or folder name.
        if (path) query.set('path', path.replace(/\/+$/, ''));
        const commits = await this.json<
          {
            sha: string;
            parents: { sha: string }[];
            commit: { author: { name: string; email: string; date: string }; message: string };
          }[]
        >(`/commits?${query}`);
        for (const each of commits) {
          seen.set(each.sha, {
            id: each.sha,
            parents: each.parents.map((parent) => parent.sha),
            author: { name: each.commit.author.name, email: each.commit.author.email },
            at: Date.parse(each.commit.author.date),
            message: each.commit.message.trimEnd(),
          });
        }
        if (commits.length < Math.min(PAGE, limit)) break;
      }
    }
    return [...seen.values()].sort((a, b) => b.at - a.at).slice(0, limit);
  }
}

const tooManyFiles = () =>
  new GitTransportError(
    'unlisted',
    'The repository has too many files for GitHub to list in one call.',
  );

/** What a used-up GitHub rate limit means, and when it ends (`reset`: GitHub's epoch seconds). */
export function limitWords(reset: number, now: number): string {
  const said = "GitHub's limit on this relay's requests is used up for now.";
  if (!(reset > 0)) return `${said} Try again in a few minutes.`;
  const minutes = Math.max(1, Math.ceil((reset * 1000 - now) / 60_000));
  return `${said} It resets in ${minutes === 1 ? 'a minute' : `${minutes} minutes`}.`;
}
