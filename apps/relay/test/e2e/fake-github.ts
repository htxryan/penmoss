/**
 * GitHub, faked over HTTP for the browser app's end-to-end suite (PEN-20): everything a relay
 * and the app it serves at `/app` ask of github.com and api.github.com, for one owner and one
 * notebook repository held in memory.
 *
 * - Setup: `POST /settings/apps/new` (the manifest form) sends the browser back to the relay
 *   with a code; `POST /app-manifests/:code/conversions` answers the App.
 * - Sign-in: `GET /login/oauth/authorize` sends the browser straight back with a code;
 *   `POST /login/oauth/access_token` answers the owner's token; `GET /user` the owner.
 * - Browsing (Add Notebook…): `/user/orgs`, `/user/repos`, a repository, its branches, a
 *   branch's tree and blobs, from the shared browse fake, over the notebook's files at head.
 * - Git: the Git Data endpoints `GitHubTransport` calls, from the shared git fake, over the
 *   same `MemoryRemote`, so a note another device pushed is the one the app shows.
 *
 * Nothing here is used in production.
 */
import { generateKeyPairSync } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { MemoryRemote } from '../../../../packages/git-notebook/src';
import { fakeGitHub } from '../../../../packages/git-notebook/test/support/fake-github';
import { FakeGitHubBrowse } from '../../../../packages/git-notebook/test/support/fake-github-browse';

export const OWNER = 'htxryan';
/** The token the owner signs in with, and saves for their notebooks. */
const TOKEN = 'github_pat_e2e0000relay';
const REPO = { owner: OWNER, name: 'notes' } as const;

interface Answer {
  readonly status: number;
  readonly headers?: Record<string, string>;
  readonly body?: unknown;
}

const json = (status: number, body: unknown): Answer => ({ status, body });

export class FakeGitHubServer {
  private readonly git: ReturnType<typeof fakeGitHub>;
  readonly browse: FakeGitHubBrowse;
  private readonly pem = generateKeyPairSync('rsa', { modulusLength: 2048 })
    .privateKey.export({ type: 'pkcs8', format: 'pem' })
    .toString();
  private server: Server | null = null;
  /** Every request, as `METHOD /path`, never a token. */
  readonly calls: string[] = [];
  /** How long each git request waits first: a slow network, set by the tests (`/__e2e/slow`). */
  private slowMs = 0;

  constructor(
    private readonly remote: MemoryRemote,
    private readonly branch: string,
  ) {
    const repository = `${REPO.owner}/${REPO.name}`;
    this.git = fakeGitHub(remote, { repository, token: TOKEN });
    this.browse = new FakeGitHubBrowse({ token: TOKEN, login: OWNER });
    this.browse.repos.push({
      owner: REPO.owner,
      name: REPO.name,
      visibility: 'private',
      defaultBranch: branch,
      pushedAt: '2026-10-29T14:00:00Z',
      canPush: true,
      files: () => this.files(),
    });
  }

  /** The notebook's files at the branch's head, as text. */
  private files(): Record<string, string> | null {
    const head = this.remote.branches.get(this.branch);
    if (!head) return null;
    const out: Record<string, string> = {};
    for (const [path, blob] of this.remote.commits.get(head)!.tree) {
      out[path] = new TextDecoder().decode(this.remote.blobs.get(blob));
    }
    return out;
  }

  private async handle(
    method: string,
    url: URL,
    auth: string | null,
    body: string,
    origin: string,
  ): Promise<Answer> {
    const path = url.pathname;
    // The tests' switch: git answers this much later from now on, as over a slow network.
    if (method === 'POST' && path === '/__e2e/slow') {
      this.slowMs = Number(url.searchParams.get('ms') ?? '0');
      return json(200, { slowMs: this.slowMs });
    }
    // Setup: GitHub makes the App from the manifest and sends the browser back with a code.
    if (method === 'POST' && path === '/settings/apps/new') {
      const manifest = JSON.parse(new URLSearchParams(body).get('manifest') ?? '{}') as {
        redirect_url?: string;
      };
      const back = new URL(manifest.redirect_url ?? '');
      back.searchParams.set('code', 'e2e-manifest-code');
      back.searchParams.set('state', url.searchParams.get('state') ?? '');
      return { status: 302, headers: { location: back.href } };
    }
    if (method === 'POST' && /^\/app-manifests\/[^/]+\/conversions$/.test(path)) {
      return json(201, {
        id: 4242,
        slug: 'htxryan-penmoss-relay',
        name: 'htxryan Penmoss Relay',
        owner: { login: OWNER },
        html_url: `${origin}/apps/htxryan-penmoss-relay`,
        client_id: 'Iv1.e2eclient',
        client_secret: 'e2e-client-secret-0123456789',
        pem: this.pem,
      });
    }
    // Sign-in: the owner has approved already, so GitHub sends the browser straight back.
    if (method === 'GET' && path === '/login/oauth/authorize') {
      const back = new URL(url.searchParams.get('redirect_uri') ?? '');
      back.searchParams.set('code', 'e2e-oauth-code');
      back.searchParams.set('state', url.searchParams.get('state') ?? '');
      return { status: 302, headers: { location: back.href } };
    }
    if (method === 'POST' && path === '/login/oauth/access_token') {
      return json(200, { access_token: TOKEN, token_type: 'bearer', scope: '' });
    }
    // The relay's App, with its JWT: installed on the owner's account, its token the owner's.
    if (method === 'GET' && /^\/repos\/[^/]+\/[^/]+\/installation$/.test(path)) {
      return json(200, { id: 1, account: { login: OWNER, type: 'User' }, app_id: 4242 });
    }
    if (path.startsWith('/app/') && auth?.startsWith('Bearer ey')) {
      if (method === 'GET' && path === '/app/installations') {
        return json(200, [
          { id: 1, account: { login: OWNER, type: 'User' }, target_type: 'User', app_id: 4242 },
        ]);
      }
      if (method === 'GET' && /^\/app\/installations\/1$/.test(path)) {
        return json(200, { id: 1, account: { login: OWNER, type: 'User' }, target_type: 'User' });
      }
      if (method === 'POST' && path === '/app/installations/1/access_tokens') {
        return json(201, {
          token: TOKEN,
          expires_at: new Date(Date.now() + 3_600_000).toISOString(),
          permissions: { contents: 'write', metadata: 'read' },
        });
      }
      return json(404, { message: 'Not Found' });
    }
    if (auth !== `Bearer ${TOKEN}` && auth !== `token ${TOKEN}`) {
      return json(401, { message: 'Bad credentials' });
    }
    if (method === 'GET' && path === '/user') {
      return json(200, { login: OWNER, id: 77, name: 'Ryan Henderson' });
    }
    const repoPath = `/repos/${REPO.owner}/${REPO.name}`;
    if (path === repoPath && method === 'GET') {
      return json(200, {
        name: REPO.name,
        full_name: `${REPO.owner}/${REPO.name}`,
        owner: { login: REPO.owner },
        private: true,
        visibility: 'private',
        default_branch: this.branch,
        permissions: { admin: true, push: true, pull: true },
      });
    }
    // A file at a branch (a notebook's notebook.json, as Add Notebook… reads it).
    const contents = path.startsWith(`${repoPath}/contents/`)
      ? decodeURIComponent(path.slice(`${repoPath}/contents/`.length))
      : null;
    const ref = url.searchParams.get('ref');
    if (method === 'GET' && contents !== null && ref && !/^[0-9a-f]{40}$/.test(ref)) {
      const text = this.files()?.[contents];
      if (text === undefined) return json(404, { message: 'Not Found' });
      return json(200, {
        type: 'file',
        path: contents,
        encoding: 'base64',
        content: Buffer.from(text, 'utf8').toString('base64'),
      });
    }
    // Browsing reads a branch's tree by name, and the blobs it named; git reads by sha.
    const byName = path.startsWith(`${repoPath}/git/trees/`) && !/\/[0-9a-f]{40}$/.test(path);
    const browseBlob =
      path.startsWith(`${repoPath}/git/blobs/`) &&
      this.browse.handle(method, url.href, auth, body).status === 200;
    if (
      !path.startsWith(`${repoPath}/`) ||
      path === `${repoPath}/branches` ||
      byName ||
      browseBlob
    ) {
      const answer = this.browse.handle(method, url.href, auth, body);
      return { status: answer.status, headers: answer.headers, body: answer.body };
    }
    if (this.slowMs > 0) await new Promise((done) => setTimeout(done, this.slowMs));
    const response = await this.git.fetch(url.href, {
      method,
      headers: auth ? { authorization: auth } : {},
      ...(body ? { body } : {}),
    });
    const type = response.headers.get('content-type') ?? '';
    if (!type.includes('json')) {
      return {
        status: response.status,
        headers: { 'content-type': type || 'application/octet-stream' },
        body: Buffer.from(await response.arrayBuffer()),
      };
    }
    const text = await response.text();
    return { status: response.status, body: text ? (JSON.parse(text) as unknown) : null };
  }

  async start(port: number): Promise<string> {
    this.server = createServer((request, response) => {
      const chunks: Buffer[] = [];
      request.on('data', (chunk: Buffer) => chunks.push(chunk));
      request.on('end', () => {
        const origin = `http://${request.headers.host ?? `127.0.0.1:${port}`}`;
        const url = new URL(request.url ?? '/', origin);
        this.calls.push(`${request.method} ${url.pathname}`);
        const auth = request.headers['authorization'] ?? null;
        this.handle(
          request.method ?? 'GET',
          url,
          auth,
          Buffer.concat(chunks).toString('utf8'),
          origin,
        )
          .then((answer) => {
            if (Buffer.isBuffer(answer.body)) {
              response.writeHead(answer.status, answer.headers ?? {});
              response.end(answer.body);
              return;
            }
            response.writeHead(answer.status, {
              'content-type': 'application/json',
              ...(answer.headers ?? {}),
            });
            response.end(answer.body === undefined ? '' : JSON.stringify(answer.body));
          })
          .catch((error: unknown) => {
            response.writeHead(500, { 'content-type': 'text/plain' });
            response.end(String(error));
          });
      });
    });
    await new Promise<void>((resolve) => this.server!.listen(port, '127.0.0.1', resolve));
    return `http://127.0.0.1:${(this.server.address() as AddressInfo).port}`;
  }

  stop(): Promise<void> {
    return new Promise((resolve) => (this.server ? this.server.close(() => resolve()) : resolve()));
  }
}
