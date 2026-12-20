/**
 * Browsing GitHub for a git notebook's repository and folder (T81, #229; A1164): the
 * repositories a credential reaches, one repository's folders with the notebooks in them, the
 * owners a new repository can go under, and making an empty private repository.
 *
 * Platform-free: an injected `fetch` that sees the method, the body and the response's headers
 * (Link paging, rate limits). The token is given per call and goes only to `api`.
 */
import { GITHUB_API, githubCall, type GitHubInit } from '@penmoss/core/github-rest';
import type { Manifest } from '@penmoss/plugins/manifest';
import { parseRepo, type PluginOrigin } from '@penmoss/plugins/origin';

export type { PluginOrigin };
import { fromBase64, toBase64 } from '@penmoss/core/base64';
import { gitHubAccount, type GitHubAccount } from './identity';
import { encodeNotebookInfo, Layout, RENDER_VERSION } from './layout';
import { unpackPlugin, type PluginArchiveKind, type UnpackedPlugin } from './plugin-archive';
import { MAX_PLUGIN_BYTES } from './plugins';

/** A fetch as this module needs it: `globalThis.fetch` and Electron's `net.fetch` both fit. */
export type BrowseFetch = (
  url: string,
  /** Its `redirect` is always 'error': a token is never carried to wherever a redirect points. */
  init: GitHubInit,
) => Promise<{
  readonly status: number;
  readonly headers: { get(name: string): string | null };
  json(): Promise<unknown>;
  /** A download's bytes (Install from GitHub). */
  arrayBuffer?(): Promise<ArrayBuffer>;
  /** The same as a stream, read only up to the 20 MB a plugin may be. */
  readonly body?: ReadableStream<Uint8Array> | null;
}>;

type RepoVisibility = 'private' | 'public' | 'internal';

/** A repository the credential reaches. */
export interface GitHubRepo {
  /** `owner/name`. */
  readonly fullName: string;
  readonly owner: string;
  readonly name: string;
  readonly visibility: RepoVisibility;
  readonly defaultBranch: string;
  /** The HTTPS clone address. */
  readonly cloneUrl: string;
  /** When it was last pushed (ISO), or null for never. */
  readonly pushedAt: string | null;
  /** The account can push to it; a read-only one can't hold a notebook. */
  readonly canPush: boolean;
  /** GitHub's size is 0: probably empty (only a hint, for ordering). */
  readonly empty: boolean;
}

export interface RepoList {
  readonly repos: readonly GitHubRepo[];
  /** More than [MAX_REPOS] were there: the oldest-pushed ones are not listed. */
  readonly more: boolean;
}

/** A folder of a repository: `''` is its root. */
export interface RepoFolder {
  readonly path: string;
  /** The notebook it holds (`<path>/.penmoss/notebook.json`), or null. */
  readonly notebook: { readonly id: string; readonly name: string } | null;
}

export interface RepoFolders {
  /** The branch has no commit yet (GitHub answers 409). */
  readonly empty: boolean;
  /** GitHub left some of the tree out: not every folder is listed. */
  readonly truncated: boolean;
  /** The root first, then the rest in path order. */
  readonly folders: readonly RepoFolder[];
}

/** The asset Install from GitHub takes from a release (PEN-296 T9). */
const PLUGIN_ASSET = 'penmoss-plugin.zip';

/** What Install from GitHub would take from a repository now. */
export interface PluginOffer {
  readonly origin: PluginOrigin;
  readonly archive: {
    readonly kind: PluginArchiveKind;
    /** The API's address for it, which redirects to the download. */
    readonly url: string;
    /** Its size, when GitHub said. */
    readonly size: number | null;
  };
}

/** A plugin fetched for Install from GitHub, as it crosses to a page: its files as pairs. */
export interface FetchedPlugin {
  readonly manifest: Manifest;
  readonly files: readonly (readonly [string, Uint8Array])[];
  readonly bytes: number;
  readonly origin: PluginOrigin;
}

/** An unpacked plugin as a page takes it. */
export function fetchedPlugin(plugin: UnpackedPlugin): FetchedPlugin {
  return {
    manifest: plugin.manifest,
    files: [...plugin.files],
    bytes: plugin.bytes,
    origin: plugin.origin,
  };
}

/** A fetched plugin as JSON carries it (the relay's answers): each file's bytes in base64. */
export interface WirePlugin extends Omit<FetchedPlugin, 'files'> {
  readonly files: readonly (readonly [string, string])[];
}

export function pluginToWire(plugin: FetchedPlugin): WirePlugin {
  return {
    ...plugin,
    files: plugin.files.map(([path, bytes]) => [path, toBase64(bytes)] as const),
  };
}

export function pluginFromWire(plugin: WirePlugin): FetchedPlugin {
  return {
    ...plugin,
    files: plugin.files.map(([path, text]) => [path, fromBase64(text)] as const),
  };
}

export interface GitHubOwner {
  readonly login: string;
  readonly kind: 'user' | 'org';
}

type BrowseReason =
  /** No credential for github.com (from git, or Penmoss's own sign-in). */
  | 'no_credential'
  /** Asking git for it took too long. */
  | 'timeout'
  /** GitHub refused the credential (401). */
  | 'unauthorized'
  /** GitHub refused the call (403 that is not a rate limit). */
  | 'forbidden'
  | 'rate_limited'
  | 'not_found'
  /** A name or branch GitHub would not take, or a 422 refusal. */
  | 'invalid'
  /** The repository name is taken. */
  | 'exists'
  /** GitHub could not be reached. */
  | 'offline'
  /** The repository holds no plugin (Install from GitHub, PEN-296 T9). */
  | 'no_plugin'
  /** The plugin is over 20 MB. */
  | 'too_big'
  /** Its manifest or archive can't be read. */
  | 'bad_plugin'
  /** Anything else GitHub answered. */
  | 'github';

export interface BrowseError {
  readonly reason: BrowseReason;
  readonly message: string;
}

const TOO_BIG: BrowseError = {
  reason: 'too_big',
  message: 'It’s bigger than 20 MB, the most a plugin may be.',
};

export type BrowseResult<T> =
  { readonly ok: true; readonly value: T } | { readonly ok: false; readonly error: BrowseError };

/** At most this many repositories load (D62: 3 pages of 100). */
export const MAX_REPOS = 300;
const PAGE = 100;
/** At most this many branches list for Pick Branch (A1621: 3 pages of 100). */
const MAX_BRANCHES = 300;
/** The notebook names read from one tree. */
const MAX_NOTEBOOKS = 20;

/**
 * GitHub's characters for an owner (a user or an organisation). Older accounts may have a
 * trailing or doubled hyphen, so only the characters and the length are checked.
 */
const OWNER = /^[A-Za-z0-9][A-Za-z0-9-]{0,38}$/;
/** GitHub's characters for a repository name. */
const REPO = /^[A-Za-z0-9._-]{1,100}$/;

export function ownerOk(owner: string): boolean {
  return OWNER.test(owner);
}

export function repoNameOk(name: string): boolean {
  return REPO.test(name) && name !== '.' && name !== '..' && !name.endsWith('.git');
}

/** A branch name git takes (the rules of `git check-ref-format --branch`). */
export function branchNameOk(branch: string): boolean {
  if (!branch || branch.length > 200) return false;
  if (branch.startsWith('-') || branch.startsWith('/') || branch.endsWith('/')) return false;
  if (branch.endsWith('.') || branch.endsWith('.lock') || branch === '@') return false;
  if (/\.\.|\/\/|@\{|\/\.|^\./.test(branch)) return false;
  // eslint-disable-next-line no-control-regex
  if (/[\x00-\x20\x7f~^:?*[\\]/.test(branch)) return false;
  return !branch.split('/').some((part) => part.endsWith('.lock'));
}

interface ApiRepo {
  full_name?: unknown;
  name?: unknown;
  owner?: { login?: unknown };
  private?: unknown;
  visibility?: unknown;
  default_branch?: unknown;
  clone_url?: unknown;
  pushed_at?: unknown;
  size?: unknown;
  permissions?: { push?: unknown; admin?: unknown };
}

const text = (value: unknown): string | null => (typeof value === 'string' ? value : null);

function repoOf(raw: ApiRepo): GitHubRepo | null {
  const fullName = text(raw.full_name);
  const name = text(raw.name);
  const owner = text(raw.owner?.login);
  const cloneUrl = text(raw.clone_url);
  if (!fullName || !name || !owner || !cloneUrl) return null;
  const visibility: RepoVisibility =
    raw.visibility === 'internal'
      ? 'internal'
      : raw.visibility === 'public' || raw.private === false
        ? 'public'
        : 'private';
  return {
    fullName,
    owner,
    name,
    visibility,
    defaultBranch: text(raw.default_branch) || 'main',
    cloneUrl,
    pushedAt: text(raw.pushed_at),
    canPush: raw.permissions?.push === true || raw.permissions?.admin === true,
    empty: raw.size === 0,
  };
}

/** The `rel="next"` address of a Link header, or null. */
function nextLink(link: string | null): string | null {
  if (!link) return null;
  for (const part of link.split(',')) {
    const match = /<([^>]+)>\s*;\s*rel="next"/.exec(part);
    if (match) return match[1]!;
  }
  return null;
}

export interface GitHubBrowseOptions {
  readonly fetch: BrowseFetch;
  /**
   * A fetch whose `redirect: 'manual'` answers the redirect with its `location`, for Install from
   * GitHub's archive; `fetch` when it does (Node, Workers). Electron's `net.fetch` doesn't: it
   * answers an opaque redirect with no address, so the Mac gives one built on `net.request`.
   */
  readonly redirects?: BrowseFetch;
  /** The API's origin (default `https://api.github.com`; tests point it at a fake). */
  readonly api?: string | null;
}

/**
 * A download's bytes, read no further than `limit`: a branch's tarball comes chunked, with no
 * length, so the read itself stops past it rather than holding a whole repository first.
 */
async function readCapped(
  response: Awaited<ReturnType<BrowseFetch>>,
  limit: number,
): Promise<Uint8Array | 'too_big' | null> {
  try {
    if (response.body) {
      const reader = response.body.getReader();
      const chunks: Uint8Array[] = [];
      let total = 0;
      for (;;) {
        const next = await reader.read();
        if (next.done) break;
        total += next.value.byteLength;
        if (total > limit) {
          await reader.cancel().catch(() => {});
          return 'too_big';
        }
        chunks.push(next.value);
      }
      const bytes = new Uint8Array(total);
      let at = 0;
      for (const chunk of chunks) {
        bytes.set(chunk, at);
        at += chunk.byteLength;
      }
      return bytes;
    }
    if (!response.arrayBuffer) return null;
    const bytes = new Uint8Array(await response.arrayBuffer());
    return bytes.byteLength > limit ? 'too_big' : bytes;
  } catch {
    return null;
  }
}

export class GitHubBrowse {
  private readonly api: string;

  constructor(private readonly options: GitHubBrowseOptions) {
    this.api = (options.api ?? GITHUB_API).replace(/\/+$/, '');
  }

  /** One call; a refusal as a reason and GitHub's words. */
  private async call(
    url: string,
    token: string | null,
    init: { method?: string; body?: unknown; accept?: string; redirect?: 'manual' } = {},
    accepts?: (status: number) => boolean,
    fetcher: BrowseFetch = this.options.fetch,
  ): Promise<
    | { ok: true; status: number; response: Awaited<ReturnType<BrowseFetch>> }
    | { ok: false; error: BrowseError; status: number }
  > {
    if (!url.startsWith(`${this.api}/`)) {
      // A Link header naming another host is never followed with the token.
      return {
        ok: false,
        status: 0,
        error: { reason: 'github', message: 'GitHub answered with another host.' },
      };
    }
    const answer = await githubCall(
      fetcher,
      url,
      { userAgent: 'Penmoss', token, redirect: 'error', ...init },
      accepts,
    );
    if (answer.kind === 'unreached') {
      return {
        ok: false,
        status: 0,
        error: {
          reason: 'offline',
          message: "Can't reach GitHub. Check the connection, or type an address.",
        },
      };
    }
    if (answer.kind === 'answered') {
      return { ok: true, status: answer.response.status, response: answer.response };
    }
    const { status, limited } = answer.refusal;
    const said = answer.refusal.detail || answer.refusal.message || null;
    const error: BrowseError = limited
      ? {
          reason: 'rate_limited',
          message:
            'GitHub is limiting requests for now. Try again in a few minutes, or type an address.',
        }
      : status === 401
        ? { reason: 'unauthorized', message: 'GitHub refused the sign-in git has for it.' }
        : status === 403
          ? { reason: 'forbidden', message: said ? `GitHub refused: ${said}` : 'GitHub refused.' }
          : status === 404
            ? {
                reason: 'not_found',
                message: 'GitHub has no such repository, or it is not shown to this sign-in.',
              }
            : status === 422
              ? /already exists/i.test(said ?? '')
                ? { reason: 'exists', message: 'A repository of that name is there already.' }
                : {
                    reason: 'invalid',
                    message: said ? `GitHub refused: ${said}` : 'GitHub refused the name.',
                  }
              : {
                  reason: 'github',
                  message: `GitHub answered ${status}${said ? `: ${said}` : ''}.`,
                };
    return { ok: false, status, error };
  }

  /** The repositories the token reaches, most recently pushed first, at most [MAX_REPOS]. */
  repos(token: string): Promise<BrowseResult<RepoList>> {
    return this.list(
      `${this.api}/user/repos?affiliation=owner,collaborator,organization_member&sort=pushed&direction=desc&per_page=${PAGE}`,
      token,
      (body) => (Array.isArray(body) ? (body as ApiRepo[]) : null),
      (repo) => repo,
    );
  }

  /**
   * The repositories a GitHub App installation's token reaches (`/installation/repositories`),
   * most recently pushed first. The App writes to each (the relay's asks for contents: write,
   * A1697), whatever the token asking was minted for.
   */
  async installed(token: string): Promise<BrowseResult<RepoList>> {
    const listed = await this.list(
      `${this.api}/installation/repositories?per_page=${PAGE}`,
      token,
      (body) => {
        const repos = (body as { repositories?: unknown } | null)?.repositories;
        return Array.isArray(repos) ? (repos as ApiRepo[]) : null;
      },
      (repo) => ({ ...repo, canPush: true }),
    );
    if (!listed.ok) return listed;
    const pushed = (repo: GitHubRepo) => repo.pushedAt ?? '';
    return {
      ok: true,
      value: {
        ...listed.value,
        repos: [...listed.value.repos].sort((a, b) => pushed(b).localeCompare(pushed(a))),
      },
    };
  }

  /** A paged list of repositories, at most [MAX_REPOS]. */
  private async list(
    first: string,
    token: string,
    itemsOf: (body: unknown) => ApiRepo[] | null,
    shape: (repo: GitHubRepo) => GitHubRepo,
  ): Promise<BrowseResult<RepoList>> {
    const repos: GitHubRepo[] = [];
    let url: string | null = first;
    let pages = 0;
    while (url && pages < MAX_REPOS / PAGE) {
      const answer = await this.call(url, token);
      if (!answer.ok) return answer;
      const items = itemsOf(await answer.response.json().catch(() => null));
      if (!items) {
        return {
          ok: false,
          error: { reason: 'github', message: 'GitHub sent a list Penmoss cannot read.' },
        };
      }
      for (const raw of items) {
        const repo = repoOf(raw);
        if (repo) repos.push(shape(repo));
      }
      pages += 1;
      url = nextLink(answer.response.headers.get('link'));
    }
    return { ok: true, value: { repos: repos.slice(0, MAX_REPOS), more: url !== null } };
  }

  /**
   * One repository's branches, the default first and then by name, at most [MAX_BRANCHES]: Pick
   * Branch lists them, since a branch can hold other folders (A1621).
   */
  async branches(
    token: string,
    fullName: string,
    defaultBranch: string,
  ): Promise<BrowseResult<readonly string[]>> {
    const [owner, name, ...rest] = fullName.split('/');
    if (!owner || !name || rest.length > 0 || !ownerOk(owner) || !repoNameOk(name)) {
      return {
        ok: false,
        error: { reason: 'invalid', message: 'That is not a GitHub repository name.' },
      };
    }
    const names: string[] = [];
    let url: string | null = `${this.api}/repos/${owner}/${name}/branches?per_page=${PAGE}`;
    let pages = 0;
    while (url && pages < MAX_BRANCHES / PAGE) {
      const answer = await this.call(url, token);
      if (!answer.ok) return answer;
      const body: unknown = await answer.response.json().catch(() => null);
      if (!Array.isArray(body)) {
        return {
          ok: false,
          error: { reason: 'github', message: 'GitHub sent a list Penmoss cannot read.' },
        };
      }
      for (const raw of body) {
        const each = text((raw as { name?: unknown } | null)?.name);
        if (each) names.push(each);
      }
      pages += 1;
      url = nextLink(answer.response.headers.get('link'));
    }
    const sorted = [...new Set(names)].sort((a, b) =>
      a === defaultBranch
        ? -1
        : b === defaultBranch
          ? 1
          : a.toLowerCase().localeCompare(b.toLowerCase()),
    );
    return { ok: true, value: sorted };
  }

  /**
   * One repository's folders at `branch`: the root first, without dot-folders or the subfolders
   * of a folder holding a notebook, each with the notebook it holds.
   */
  async folders(
    token: string,
    fullName: string,
    branch: string,
  ): Promise<BrowseResult<RepoFolders>> {
    const [owner, name, ...rest] = fullName.split('/');
    if (!owner || !name || rest.length > 0 || !ownerOk(owner) || !repoNameOk(name)) {
      return {
        ok: false,
        error: { reason: 'invalid', message: 'That is not a GitHub repository name.' },
      };
    }
    if (!branchNameOk(branch)) {
      return {
        ok: false,
        error: { reason: 'invalid', message: `“${branch}” is not a branch name git takes.` },
      };
    }
    const base = `${this.api}/repos/${owner}/${name}`;
    const answer = await this.call(
      `${base}/git/trees/${encodeURIComponent(branch)}?recursive=1`,
      token,
    );
    if (!answer.ok) {
      // An empty repository has no tree yet; a missing branch of one that has commits is a 404.
      if (answer.status === 409) {
        return {
          ok: true,
          value: { empty: true, truncated: false, folders: [{ path: '', notebook: null }] },
        };
      }
      return answer;
    }
    const body = (await answer.response.json().catch(() => null)) as {
      tree?: Array<{ path?: unknown; type?: unknown; sha?: unknown }>;
      truncated?: unknown;
    } | null;
    const entries = body && Array.isArray(body.tree) ? body.tree : [];
    const dirs = new Set<string>();
    const notebookBlobs = new Map<string, string>();
    for (const entry of entries) {
      const path = text(entry.path);
      if (!path) continue;
      if (entry.type === 'tree') dirs.add(path);
      if (
        entry.type === 'blob' &&
        (path === '.penmoss/notebook.json' || path.endsWith('/.penmoss/notebook.json'))
      ) {
        const sha = text(entry.sha);
        if (sha)
          notebookBlobs.set(
            path.slice(0, -'.penmoss/notebook.json'.length).replace(/\/$/, ''),
            sha,
          );
      }
    }
    const notebooks = new Map<string, { id: string; name: string }>();
    for (const [folder, sha] of [...notebookBlobs].slice(0, MAX_NOTEBOOKS)) {
      const blob = await this.call(`${base}/git/blobs/${encodeURIComponent(sha)}`, token);
      if (!blob.ok) continue;
      try {
        const content = (await blob.response.json()) as { content?: unknown };
        const parsed = JSON.parse(
          new TextDecoder().decode(fromBase64(text(content.content) ?? '')),
        ) as {
          id?: unknown;
          name?: unknown;
        };
        const id = text(parsed.id);
        if (id) notebooks.set(folder, { id, name: text(parsed.name) || 'Notebook' });
      } catch {
        // A notebook.json Penmoss cannot read is listed as a plain folder.
      }
    }
    const hidden = (path: string) =>
      path.split('/').some((part) => part.startsWith('.')) ||
      [...notebooks.keys()].some((folder) =>
        folder === '' ? true : path.startsWith(`${folder}/`),
      );
    const folders: RepoFolder[] = [{ path: '', notebook: notebooks.get('') ?? null }];
    for (const path of [...dirs].sort()) {
      if (hidden(path)) continue;
      folders.push({ path, notebook: notebooks.get(path) ?? null });
    }
    return { ok: true, value: { empty: false, truncated: body?.truncated === true, folders } };
  }

  /**
   * The account `token` belongs to (`GET /user`): what its commits' no-reply address is made from
   * (PEN-399).
   */
  async account(token: string): Promise<BrowseResult<GitHubAccount>> {
    const me = await this.call(`${this.api}/user`, token);
    if (!me.ok) return me;
    const account = gitHubAccount(await me.response.json().catch(() => null));
    return account
      ? { ok: true, value: account }
      : { ok: false, error: { reason: 'github', message: 'GitHub did not say who is signed in.' } };
  }

  /** The owners a new repository can go under: the account, then its organisations. */
  async owners(token: string): Promise<BrowseResult<readonly GitHubOwner[]>> {
    const me = await this.call(`${this.api}/user`, token);
    if (!me.ok) return me;
    const user = (await me.response.json().catch(() => null)) as { login?: unknown } | null;
    const login = text(user?.login);
    if (!login)
      return {
        ok: false,
        error: { reason: 'github', message: 'GitHub did not say who is signed in.' },
      };
    const owners: GitHubOwner[] = [{ login, kind: 'user' }];
    const orgs = await this.call(`${this.api}/user/orgs?per_page=100`, token);
    if (orgs.ok) {
      const list: unknown = await orgs.response.json().catch(() => null);
      if (Array.isArray(list)) {
        for (const org of list as Array<{ login?: unknown }>) {
          const name = text(org.login);
          if (name) owners.push({ login: name, kind: 'org' });
        }
      }
    }
    return { ok: true, value: owners };
  }

  /** Makes an empty private repository under `owner` (the account's own, or an organisation's). */
  async createRepo(
    token: string,
    owner: GitHubOwner,
    name: string,
  ): Promise<BrowseResult<GitHubRepo>> {
    if (!ownerOk(owner.login)) {
      return {
        ok: false,
        error: { reason: 'invalid', message: 'That is not a GitHub account or organisation.' },
      };
    }
    if (!repoNameOk(name)) {
      return {
        ok: false,
        error: {
          reason: 'invalid',
          message: 'Use letters, digits, hyphens, dots and underscores for the repository name.',
        },
      };
    }
    const url =
      owner.kind === 'org' ? `${this.api}/orgs/${owner.login}/repos` : `${this.api}/user/repos`;
    const answer = await this.call(url, token, {
      method: 'POST',
      body: { name, private: true, auto_init: false, description: 'Notes kept by Penmoss' },
    });
    if (!answer.ok) return answer;
    const repo = repoOf((await answer.response.json().catch(() => ({}))) as ApiRepo);
    if (!repo)
      return {
        ok: false,
        error: { reason: 'github', message: 'GitHub made the repository but did not say where.' },
      };
    return { ok: true, value: { ...repo, canPush: true, empty: true } };
  }

  /**
   * What `repo` (`owner/name` or a github.com address) offers as a plugin now (PEN-296 T9): its
   * latest release's `penmoss-plugin.zip`, else its default branch at its head. A null token asks
   * GitHub without signing in, which reaches public repositories.
   */
  async pluginOffer(token: string | null, repo: string): Promise<BrowseResult<PluginOffer>> {
    const name = parseRepo(repo);
    if (!name) {
      return {
        ok: false,
        error: { reason: 'invalid', message: 'Give a repository as owner/name or its address.' },
      };
    }
    const base = `${this.api}/repos/${name}`;
    const info = await this.call(base, token);
    if (!info.ok) return info;
    const body = (await info.response.json()) as { full_name?: unknown; default_branch?: unknown };
    const fullName = typeof body.full_name === 'string' ? body.full_name : name;
    const latest = await this.call(
      `${base}/releases/latest`,
      token,
      {},
      (s) => s === 200 || s === 404,
    );
    if (!latest.ok) return latest;
    if (latest.status === 200) {
      const release = (await latest.response.json()) as {
        tag_name?: unknown;
        assets?: { name?: unknown; size?: unknown; url?: unknown }[];
      };
      const asset = (Array.isArray(release.assets) ? release.assets : []).find(
        (each) => each.name === PLUGIN_ASSET,
      );
      if (typeof release.tag_name === 'string' && asset && typeof asset.url === 'string') {
        const size = typeof asset.size === 'number' ? asset.size : null;
        if (size !== null && size > MAX_PLUGIN_BYTES) return { ok: false, error: TOO_BIG };
        return {
          ok: true,
          value: {
            origin: { repo: fullName, release: release.tag_name, branch: null, commit: null },
            archive: { kind: 'zip', url: asset.url, size },
          },
        };
      }
    }
    const branch = typeof body.default_branch === 'string' ? body.default_branch : 'main';
    const head = await this.call(`${base}/branches/${encodeURIComponent(branch)}`, token);
    if (!head.ok) {
      return head.status === 404
        ? { ok: false, error: { reason: 'no_plugin', message: 'That repository is empty.' } }
        : head;
    }
    const sha = ((await head.response.json()) as { commit?: { sha?: unknown } }).commit?.sha;
    if (typeof sha !== 'string') {
      return { ok: false, error: { reason: 'github', message: 'GitHub didn’t name the commit.' } };
    }
    return {
      ok: true,
      value: {
        origin: { repo: fullName, release: null, branch, commit: sha },
        archive: { kind: 'tar.gz', url: `${base}/tarball/${sha}`, size: null },
      },
    };
  }

  /**
   * The plugin `offer` names, downloaded and unpacked. The token goes only to the API: the
   * download it redirects to is fetched without it.
   */
  async plugin(token: string | null, offer: PluginOffer): Promise<BrowseResult<UnpackedPlugin>> {
    const first = await this.call(
      offer.archive.url,
      token,
      {
        redirect: 'manual',
        ...(offer.archive.kind === 'zip' ? { accept: 'application/octet-stream' } : {}),
      },
      (s) => s === 200 || (s >= 301 && s <= 308),
      this.options.redirects ?? this.options.fetch,
    );
    if (!first.ok) return first;
    let response = first.response;
    if (first.status !== 200) {
      const location = response.headers.get('location');
      const scheme = new URL(this.api).protocol;
      let to: URL | null;
      try {
        to = location ? new URL(location, offer.archive.url) : null;
      } catch {
        to = null;
      }
      if (!to || (to.protocol !== 'https:' && to.protocol !== scheme)) {
        return { ok: false, error: { reason: 'github', message: 'GitHub gave no download.' } };
      }
      try {
        response = await this.options.fetch(to.toString(), {
          method: 'GET',
          headers: { 'user-agent': 'Penmoss' },
        });
      } catch {
        return {
          ok: false,
          error: { reason: 'offline', message: 'The download from GitHub didn’t finish.' },
        };
      }
      if (response.status !== 200) {
        return {
          ok: false,
          error: { reason: 'github', message: `GitHub’s download answered ${response.status}.` },
        };
      }
    }
    const length = Number(response.headers.get('content-length') ?? NaN);
    if (Number.isFinite(length) && length > MAX_PLUGIN_BYTES) return { ok: false, error: TOO_BIG };
    const read = await readCapped(response, MAX_PLUGIN_BYTES);
    if (read === 'too_big') return { ok: false, error: TOO_BIG };
    if (!read) {
      return {
        ok: false,
        error: { reason: 'offline', message: 'The download from GitHub didn’t finish.' },
      };
    }
    const bytes = read;
    return unpackPlugin({ kind: offer.archive.kind, bytes }, offer.origin);
  }

  /**
   * Reads `.penmoss/notebook.json` at `fullName` / `branch` / `root`. Returns `null` when the
   * file is absent (404), `{ id, name }` when present, or a `BrowseError`.
   */
  async notebookFile(
    token: string,
    fullName: string,
    branch: string,
    root = '',
  ): Promise<BrowseResult<{ readonly id: string; readonly name: string } | null>> {
    const [owner, name, ...rest] = fullName.split('/');
    if (!owner || !name || rest.length > 0 || !ownerOk(owner) || !repoNameOk(name)) {
      return {
        ok: false,
        error: { reason: 'invalid', message: 'That is not a GitHub repository name.' },
      };
    }
    if (!branchNameOk(branch)) {
      return {
        ok: false,
        error: { reason: 'invalid', message: `“${branch}” is not a branch name git takes.` },
      };
    }
    const normalizedRoot = root && !root.endsWith('/') ? `${root}/` : root;
    const filePath = new Layout(normalizedRoot).notebook
      .split('/')
      .map(encodeURIComponent)
      .join('/');
    const answer = await this.call(
      `${this.api}/repos/${owner}/${name}/contents/${filePath}?ref=${encodeURIComponent(branch)}`,
      token,
    );
    if (!answer.ok) {
      if (answer.status === 404) return { ok: true, value: null };
      return answer;
    }
    const where = `${fullName} on ${branch}${root ? `, in ${root}` : ''}`;
    const body = (await answer.response.json().catch(() => null)) as { content?: unknown } | null;
    try {
      const content = typeof body?.content === 'string' ? body.content : '';
      const info = JSON.parse(new TextDecoder().decode(fromBase64(content))) as {
        name?: unknown;
        id?: unknown;
      };
      if (typeof info.name !== 'string' || typeof info.id !== 'string') throw new Error('fields');
      return { ok: true, value: { id: info.id, name: info.name } };
    } catch {
      return {
        ok: false,
        error: {
          reason: 'invalid',
          message: `The .penmoss/notebook.json in ${where} can’t be read as a Penmoss notebook.`,
        },
      };
    }
  }

  /**
   * Commits `.penmoss/notebook.json` at `fullName` / `branch` / `root` through the contents API,
   * which works on an empty repository too.
   */
  async createNotebookFile(
    token: string,
    fullName: string,
    branch: string,
    root: string,
    notebook: { readonly id: string; readonly name: string },
  ): Promise<BrowseResult<null>> {
    const [owner, name, ...rest] = fullName.split('/');
    if (!owner || !name || rest.length > 0 || !ownerOk(owner) || !repoNameOk(name)) {
      return {
        ok: false,
        error: { reason: 'invalid', message: 'That is not a GitHub repository name.' },
      };
    }
    if (!branchNameOk(branch)) {
      return {
        ok: false,
        error: { reason: 'invalid', message: `“${branch}” is not a branch name git takes.` },
      };
    }
    const normalizedRoot = root && !root.endsWith('/') ? `${root}/` : root;
    const filePath = new Layout(normalizedRoot).notebook
      .split('/')
      .map(encodeURIComponent)
      .join('/');
    const bytes = encodeNotebookInfo({ ...notebook, format: 1, renderVersion: RENDER_VERSION });
    const answer = await this.call(
      `${this.api}/repos/${owner}/${name}/contents/${filePath}`,
      token,
      {
        method: 'PUT',
        body: {
          message: `Make the notebook “${notebook.name}”`,
          content: toBase64(bytes),
          branch,
        },
      },
    );
    if (!answer.ok) return answer;
    return { ok: true, value: null };
  }
}
