/**
 * A fake of the GitHub calls repository browsing makes (T81, A1164): `GET /user`,
 * `/user/repos` (Link paging), `/user/orgs`, a branch's recursive tree, blobs, and
 * `POST /user/repos` / `/orgs/{org}/repos`. One token is accepted. Sign in with GitHub's device
 * flow (T82, A1172) too: `POST /login/device/code` and `/login/oauth/access_token`, scripted. The core is `handle`, so the
 * same fake answers as a `fetch` (unit tests, the web E2E's stand-in Mac) and over HTTP (`serve`,
 * the Electron E2E).
 */
import { createHash } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { BrowseFetch } from '../../src/github-browse';
import { tarGzOf } from './archives';

export interface FakeBrowseRepo {
  readonly owner: string;
  readonly name: string;
  readonly visibility?: 'private' | 'public' | 'internal';
  readonly defaultBranch?: string;
  readonly pushedAt?: string | null;
  readonly canPush?: boolean;
  /** Defaults to `https://github.com/<owner>/<name>.git`. */
  readonly cloneUrl?: string;
  /**
   * The branch's files (path → text), read at each request; null or empty: no commit yet (409).
   * A function lets the web E2E read them from a real bare repository.
   */
  readonly files?:
    Readonly<Record<string, string>> | null | (() => Readonly<Record<string, string>> | null);
  /** Other branches' files (name → path → text), beside the default branch's `files` (A1621). */
  readonly branches?: Readonly<Record<string, Readonly<Record<string, string>>>>;
  /** GitHub's `size`; default 0 for an empty one, else 1. */
  readonly size?: number;
  readonly truncated?: boolean;
  /**
   * Its releases, the latest last, each with its assets (name → bytes), for Install from GitHub
   * (PEN-296 T9). A public repository's are read without signing in, as GitHub's are.
   */
  releases?: { readonly tag: string; readonly assets: Readonly<Record<string, Uint8Array>> }[];
}

/** What a poll of the device flow answers: GitHub's errors, or the token. */
export type DevicePoll = 'pending' | 'slow_down' | 'denied' | 'expired' | 'token';

export interface FakeAnswer {
  readonly status: number;
  readonly headers: Record<string, string>;
  /** JSON, or a download's bytes. */
  readonly body: unknown;
}

export interface FakeRequest {
  readonly method: string;
  readonly path: string;
  readonly auth: string | null;
  readonly body: unknown;
}

const sha = (text: string) => createHash('sha1').update(text).digest('hex');

export class FakeGitHubBrowse {
  readonly requests: FakeRequest[] = [];
  repos: FakeBrowseRepo[] = [];
  orgs: string[] = [];
  /** The next answer, whatever is asked (a 401, a rate limit, a 422). */
  failNext: FakeAnswer | null = null;
  /** Makes a created repository's clone address (the web E2E makes a bare repository). */
  onCreate: ((owner: string, name: string) => string) | null = null;
  private blobs = new Map<string, string>();
  /** The device flow (A1172): the app's client id, the code shown, and what polls answer. */
  readonly device = {
    clientId: 'Iv1.e2e0penmoss',
    userCode: 'WDJB-MJHT',
    deviceCode: 'device-code-e2e',
    /** Seconds between polls GitHub asks for; the suites ask for very little. */
    interval: 0.05,
    expiresIn: 900,
    /** Answers for the next polls, in order; then `pending` until `approved`. */
    polls: [] as DevicePoll[],
    approved: false,
    codes: 0,
  };

  constructor(readonly options: { token: string; login: string; base?: string }) {}

  get base(): string {
    return this.options.base ?? 'https://api.github.test';
  }

  reset(): void {
    this.requests.length = 0;
    this.repos = [];
    this.orgs = [];
    this.failNext = null;
    this.blobs.clear();
    this.device.polls = [];
    this.device.approved = false;
    this.device.codes = 0;
  }

  /** The person approves the sign-in on GitHub: the next poll gets the token. */
  approve(): void {
    this.device.approved = true;
  }

  private deviceAnswer(path: string, origin: string, body: unknown): FakeAnswer | null {
    const json = (status: number, value: unknown): FakeAnswer => ({
      status,
      headers: {},
      body: value,
    });
    const form = new URLSearchParams(typeof body === 'string' ? body : '');
    if (path === '/login/device/code') {
      if (form.get('client_id') !== this.device.clientId) {
        return json(401, { error: 'incorrect_client_credentials' });
      }
      this.device.codes++;
      return json(200, {
        device_code: this.device.deviceCode,
        user_code: this.device.userCode,
        verification_uri: `${origin}/login/device`,
        expires_in: this.device.expiresIn,
        interval: this.device.interval,
      });
    }
    if (path === '/login/oauth/access_token') {
      if (
        form.get('client_id') !== this.device.clientId ||
        form.get('device_code') !== this.device.deviceCode ||
        form.get('grant_type') !== 'urn:ietf:params:oauth:grant-type:device_code'
      ) {
        return json(200, { error: 'incorrect_device_code' });
      }
      const next = this.device.polls.shift() ?? (this.device.approved ? 'token' : 'pending');
      switch (next) {
        case 'token':
          return json(200, {
            access_token: this.options.token,
            token_type: 'bearer',
            scope: 'repo,read:org',
          });
        case 'pending':
          return json(200, { error: 'authorization_pending' });
        case 'slow_down':
          return json(200, { error: 'slow_down', interval: this.device.interval + 0.05 });
        case 'denied':
          return json(200, { error: 'access_denied' });
        case 'expired':
          return json(200, { error: 'expired_token' });
      }
    }
    return null;
  }

  private filesOf(repo: FakeBrowseRepo): Readonly<Record<string, string>> | null {
    const files = typeof repo.files === 'function' ? repo.files() : repo.files;
    return files && Object.keys(files).length > 0 ? files : null;
  }

  private apiRepo(repo: FakeBrowseRepo) {
    const files = this.filesOf(repo);
    return {
      full_name: `${repo.owner}/${repo.name}`,
      name: repo.name,
      owner: { login: repo.owner },
      private: (repo.visibility ?? 'private') !== 'public',
      visibility: repo.visibility ?? 'private',
      default_branch: repo.defaultBranch ?? 'main',
      clone_url: repo.cloneUrl ?? `https://github.com/${repo.owner}/${repo.name}.git`,
      pushed_at: repo.pushedAt ?? null,
      size: repo.size ?? (files ? 1 : 0),
      permissions: { admin: false, push: repo.canPush ?? true, pull: true },
    };
  }

  /** A branch's commit: changes with its files. */
  private commitOf(repo: FakeBrowseRepo): string {
    return sha(`commit:${JSON.stringify(this.filesOf(repo))}`);
  }

  /**
   * Install from GitHub's calls (PEN-296 T9): a repository, its latest release, a branch, and
   * the asset and tarball, which redirect to a download that refuses a token.
   */
  private pluginAnswer(method: string, url: URL, auth: string | null): FakeAnswer | null {
    const json = (status: number, value: unknown, headers: Record<string, string> = {}) => ({
      status,
      headers,
      body: value,
    });
    const path = url.pathname;
    if (method !== 'GET') return null;
    const download = /^\/download\/([^/]+)\/([^/]+)\/(asset|tarball)\/(.+)$/.exec(path);
    const api =
      /^\/repos\/([^/]+)\/([^/]+)(\/releases\/latest|\/releases\/assets\/\d+|\/branches\/[^/]+|\/tarball\/[^/]+)?$/.exec(
        path,
      );
    const match = download ?? api;
    if (!match) return null;
    const repo = this.repos.find((each) => each.owner === match[1] && each.name === match[2]);
    if (download) {
      if (auth) return json(400, { message: 'A download never carries the token.' });
      if (!repo) return json(404, { message: 'Not Found' });
      let bytes: Uint8Array | undefined;
      if (download[3] === 'asset') {
        const [release, name] = decodeURIComponent(download[4]!).split('/');
        bytes = repo.releases?.find((each) => each.tag === release)?.assets[name!];
      } else if (download[4] === this.commitOf(repo)) {
        bytes = tarGzOf(
          this.filesOf(repo) ?? {},
          `${repo.owner}-${repo.name}-${download[4].slice(0, 7)}`,
        );
      }
      if (!bytes) return json(404, { message: 'Not Found' });
      return {
        status: 200,
        headers: {
          'content-type': 'application/octet-stream',
          'content-length': String(bytes.length),
        },
        body: bytes,
      };
    }
    const signedIn = auth === `Bearer ${this.options.token}`;
    if (!repo || (!signedIn && repo.visibility !== 'public')) {
      if (auth && !signedIn) return json(401, { message: 'Bad credentials' });
      // Only a repository the request may see is asked about here; others go on as before.
      // Without a sign-in, GitHub answers 404 for a repository it doesn't show.
      if (!repo && !api![3] && auth) return null;
      return json(404, { message: 'Not Found' });
    }
    const rest = api![3] ?? '';
    const origin = url.origin;
    const base = `/repos/${repo.owner}/${repo.name}`;
    if (rest === '') return json(200, this.apiRepo(repo));
    if (rest === '/releases/latest') {
      const latest = repo.releases?.at(-1);
      if (!latest) return json(404, { message: 'Not Found' });
      return json(200, {
        tag_name: latest.tag,
        assets: Object.entries(latest.assets).map(([name, bytes], i) => ({
          name,
          size: bytes.length,
          url: `${origin}${base}/releases/assets/${repo.releases!.length * 100 + i}`,
        })),
      });
    }
    const asset = /^\/releases\/assets\/(\d+)$/.exec(rest);
    if (asset) {
      const id = Number(asset[1]);
      const release = repo.releases?.[Math.floor(id / 100) - 1];
      const name = release ? Object.keys(release.assets)[id % 100] : undefined;
      if (!release || !name) return json(404, { message: 'Not Found' });
      return json(302, null, {
        location: `${origin}/download/${repo.owner}/${repo.name}/asset/${encodeURIComponent(`${release.tag}/${name}`)}`,
      });
    }
    const branch = /^\/branches\/(.+)$/.exec(rest);
    if (branch) {
      if (decodeURIComponent(branch[1]!) !== (repo.defaultBranch ?? 'main') || !this.filesOf(repo))
        return json(404, { message: 'Branch not found' });
      return json(200, {
        name: repo.defaultBranch ?? 'main',
        commit: { sha: this.commitOf(repo) },
      });
    }
    const tarball = /^\/tarball\/(.+)$/.exec(rest);
    return json(302, null, {
      location: `${origin}/download/${repo.owner}/${repo.name}/tarball/${tarball![1]!}`,
    });
  }

  /** One request, as GitHub would answer it. */
  handle(method: string, url: string, auth: string | null, raw: unknown): FakeAnswer {
    const parsed = new URL(url);
    const path = parsed.pathname;
    if (method === 'POST' && path.startsWith('/login/')) {
      this.requests.push({ method, path, auth, body: raw });
      return this.deviceAnswer(path, parsed.origin, raw) ?? { status: 404, headers: {}, body: {} };
    }
    // The API takes JSON: a body arrives as its text.
    const body: unknown = typeof raw === 'string' ? (raw ? JSON.parse(raw) : null) : raw;
    this.requests.push({ method, path: `${path}${parsed.search}`, auth, body });
    if (this.failNext) {
      const answer = this.failNext;
      this.failNext = null;
      return answer;
    }
    const json = (
      status: number,
      value: unknown,
      headers: Record<string, string> = {},
    ): FakeAnswer => ({
      status,
      headers,
      body: value,
    });
    const plugin = this.pluginAnswer(method, parsed, auth);
    if (plugin) return plugin;
    if (auth !== `Bearer ${this.options.token}`) return json(401, { message: 'Bad credentials' });
    if (method === 'GET' && path === '/user') return json(200, { login: this.options.login });
    if (method === 'GET' && path === '/user/orgs')
      return json(
        200,
        this.orgs.map((login) => ({ login })),
      );
    if (method === 'GET' && path === '/user/repos') {
      const perPage = Number(parsed.searchParams.get('per_page') ?? 30);
      const page = Number(parsed.searchParams.get('page') ?? 1);
      const sorted = [...this.repos].sort((a, b) =>
        (b.pushedAt ?? '').localeCompare(a.pushedAt ?? ''),
      );
      const slice = sorted.slice((page - 1) * perPage, page * perPage);
      const headers: Record<string, string> = {};
      if (page * perPage < sorted.length) {
        const next = new URL(url);
        next.searchParams.set('page', String(page + 1));
        headers['link'] = `<${next.toString()}>; rel="next"`;
      }
      return json(
        200,
        slice.map((repo) => this.apiRepo(repo)),
        headers,
      );
    }
    if (method === 'GET' && path === '/installation/repositories') {
      // An App installation's list: unsorted, inside an object, permissions as the token's.
      return json(200, {
        total_count: this.repos.length,
        repositories: this.repos.map((repo) => ({
          ...this.apiRepo(repo),
          permissions: { pull: true, push: false },
        })),
      });
    }
    if (method === 'POST' && (path === '/user/repos' || /^\/orgs\/[^/]+\/repos$/.test(path))) {
      const owner = path === '/user/repos' ? this.options.login : path.split('/')[2]!;
      if (owner !== this.options.login && !this.orgs.includes(owner))
        return json(404, { message: 'Not Found' });
      const name = (body as { name?: unknown } | null)?.name;
      if (typeof name !== 'string') return json(422, { message: 'Validation Failed' });
      if (
        this.repos.some(
          (repo) => repo.owner === owner && repo.name.toLowerCase() === name.toLowerCase(),
        )
      ) {
        return json(422, {
          message: 'Repository creation failed.',
          errors: [
            {
              resource: 'Repository',
              code: 'custom',
              field: 'name',
              message: 'name already exists on this account',
            },
          ],
        });
      }
      const repo: FakeBrowseRepo = {
        owner,
        name,
        visibility: 'private',
        pushedAt: new Date().toISOString(),
        canPush: true,
        files: null,
        ...(this.onCreate ? { cloneUrl: this.onCreate(owner, name) } : {}),
      };
      this.repos.push(repo);
      return json(201, this.apiRepo(repo));
    }
    const branches = /^\/repos\/([^/]+)\/([^/]+)\/branches$/.exec(path);
    if (method === 'GET' && branches) {
      const repo = this.repos.find(
        (each) => each.owner === branches[1] && each.name === branches[2],
      );
      if (!repo) return json(404, { message: 'Not Found' });
      const names = [
        ...(this.filesOf(repo) ? [repo.defaultBranch ?? 'main'] : []),
        ...Object.keys(repo.branches ?? {}),
      ];
      return json(
        200,
        names.map((name) => ({ name, commit: { sha: sha(`branch:${name}`) } })),
      );
    }
    const tree = /^\/repos\/([^/]+)\/([^/]+)\/git\/trees\/(.+)$/.exec(path);
    if (method === 'GET' && tree) {
      const repo = this.repos.find((each) => each.owner === tree[1] && each.name === tree[2]);
      if (!repo) return json(404, { message: 'Not Found' });
      const asked = decodeURIComponent(tree[3]!);
      const other = repo.branches?.[asked];
      const files = other ?? this.filesOf(repo);
      if (!files) return json(409, { message: 'Git Repository is empty.' });
      if (!other && asked !== (repo.defaultBranch ?? 'main'))
        return json(404, { message: 'Not Found' });
      const entries: Array<{ path: string; type: string; sha: string }> = [];
      const dirs = new Set<string>();
      for (const [file, content] of Object.entries(files)) {
        const id = sha(content);
        this.blobs.set(id, content);
        entries.push({ path: file, type: 'blob', sha: id });
        const parts = file.split('/');
        for (let i = 1; i < parts.length; i++) dirs.add(parts.slice(0, i).join('/'));
      }
      for (const dir of dirs) entries.push({ path: dir, type: 'tree', sha: sha(`tree:${dir}`) });
      return json(200, { sha: sha('root'), tree: entries, truncated: repo.truncated === true });
    }
    const blob = /^\/repos\/[^/]+\/[^/]+\/git\/blobs\/([0-9a-f]+)$/.exec(path);
    if (method === 'GET' && blob) {
      const content = this.blobs.get(blob[1]!);
      if (content === undefined) return json(404, { message: 'Not Found' });
      return json(200, { content: Buffer.from(content).toString('base64'), encoding: 'base64' });
    }
    return json(404, { message: 'Not Found' });
  }

  /** The fake as a fetch. */
  readonly fetch: BrowseFetch = (url, init) => {
    const answer = this.handle(
      init.method ?? 'GET',
      url,
      // Header names are case-insensitive, as a real fetch takes them.
      new Headers(init.headers).get('authorization'),
      init.body ?? null,
    );
    const headers = new Map(Object.entries(answer.headers).map(([k, v]) => [k.toLowerCase(), v]));
    return Promise.resolve({
      status: answer.status,
      headers: { get: (name: string) => headers.get(name.toLowerCase()) ?? null },
      json: () => Promise.resolve(answer.body),
      arrayBuffer: () =>
        Promise.resolve(
          answer.body instanceof Uint8Array
            ? answer.body.slice().buffer
            : new TextEncoder().encode(JSON.stringify(answer.body)).buffer,
        ),
    });
  };

  /** The fake over HTTP on loopback; resolves to its origin and a close. */
  async serve(port = 0): Promise<{ origin: string; close: () => Promise<void> }> {
    const server: Server = createServer((request, response) => {
      const chunks: Buffer[] = [];
      request.on('data', (chunk: Buffer) => chunks.push(chunk));
      request.on('end', () => {
        const text = Buffer.concat(chunks).toString('utf8');
        const origin = `http://${request.headers.host ?? '127.0.0.1'}`;
        const answer = this.handle(
          request.method ?? 'GET',
          `${origin}${request.url ?? '/'}`,
          request.headers['authorization'] ?? null,
          text,
        );
        response.writeHead(answer.status, {
          'content-type': 'application/json',
          ...answer.headers,
        });
        response.end(answer.body instanceof Uint8Array ? answer.body : JSON.stringify(answer.body));
      });
    });
    await new Promise<void>((resolve) => server.listen(port, '127.0.0.1', resolve));
    const address = server.address() as AddressInfo;
    return {
      origin: `http://127.0.0.1:${address.port}`,
      close: () => new Promise<void>((resolve) => server.close(() => resolve())),
    };
  }
}
