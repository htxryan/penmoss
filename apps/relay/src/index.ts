/**
 * The relay Worker (T55, D48): claude.ai's custom connector for Penmoss git notebooks.
 *
 * `/mcp` is MCP over HTTP, behind OAuth 2.1 (`@cloudflare/workers-oauth-provider`, with the
 * sign-in and the relay's own pages in login.ts). Every call goes to one Durable Object, which
 * holds the relay's settings (its GitHub App, made at `/setup`) and each notebook's copy, and runs
 * the local MCP server's tools on the git-notebook engine over GitHub's API. The relay stores no
 * notes that GitHub does not: each copy is a cache, rebuilt from its repository.
 */
import { mcpRefusal, refusal } from './answers';
import { OAuthProvider } from '@cloudflare/workers-oauth-provider';
import { GitHubBrowse } from '@penmoss/git-notebook/github-browse';
import { AddBridge, keepOwnerToken } from './add-bridge';
import { BrowserAnalytics, type AnalyticsCall, type BrowserContext } from './browser-analytics';
import { BrowserGit, type BrowserGitAnswer } from './browser-git';
import {
  BrowserWriters,
  type Borrower,
  type WriterAnswer,
  type WriterCall,
} from './browser-writers';
import type { LaunchBlockBrowser } from './block-render';
import './quickjs-wasm';
import { DurableObject } from 'cloudflare:workers';
import { credentialsOf, keepApp, readApp, summaryOf, type AppSummary, type StoredApp } from './app';
import { placeKey, readBasics, readConfig, sameLogin, type RelaySettings } from './config';
import { iconResponse } from './icon';
import { wellKnownResponse } from './well-known';
import { AppTokens, type OwnerToken } from './github-auth';
import { branchesOf, type Answer, type GitHubCall } from './github-api';
import { namedIn, placesOf, readNotebookList, writeNotebookList } from './notebook-list';
import { loginHandler, type GrantProps } from './login';
import { storeOf, type LoginEnv, type RelayStore } from './store';
import type { NotebookRow } from './notebooks';
import { prefixOf, Relay } from './relay';
import { PrefixedBlobs, SqlBlobs } from './storage';
import { appRelease, relayVersion } from './version';

export interface Env extends LoginEnv, RelaySettings {
  /** The relay's public origin, its OAuth resource; unset, the origin it was reached at. */
  readonly RELAY_ORIGIN?: string;
  /** Where a browser's usage events go (tests: a fake ingest); unset, t.penmoss.app. */
  readonly PENMOSS_ANALYTICS_URL?: string;
}

/** Workers' `fetch`, called unbound (a method reference loses its `this` and throws). */
const workerFetch: typeof fetch = (input, init) => fetch(input, init);

/** Add Notebook's bridge calls the page may make (`AddBridge`), by name. */
const ADD_CALLS = new Set([
  'list',
  'add',
  'repos',
  'folders',
  'branches',
  'owners',
  'create',
  'gitLogin',
  'pluginLatest',
  'plugin',
  'status',
  'save',
  'remove',
]);

export class RelayNotebook extends DurableObject<Env> implements RelayStore {
  private readonly blobs: SqlBlobs;
  private built: Relay | { readonly problem: string } | null = null;
  private browserGit: BrowserGit | null = null;
  /** A kept browser's usage record, in its own object (`analytics:<browser>`, A1713). */
  private browserAnalytics: BrowserAnalytics | null = null;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    this.blobs = new SqlBlobs(ctx.storage);
  }

  /** The notebooks' relay, made from the settings, the App and the list (again on each change). */
  private relay(): Relay | { readonly problem: string } {
    if (this.built) return this.built;
    const app = readApp(this.blobs);
    const config = readConfig(
      this.env,
      app ? credentialsOf(app) : null,
      placesOf(readNotebookList(this.blobs)),
    );
    this.built =
      'problem' in config
        ? config
        : new Relay(config, {
            blobs: this.blobs,
            scheduleSync: (at) => this.ctx.storage.setAlarm(at),
            log: (text) => console.log(text),
            // Penmoss's own plugins' files, from the app's assets, and Browser Rendering for the
            // blocks agents make (PEN-296 T5).
            ...(this.env.ASSETS ? { shippedFile: shippedFileOf(this.env.ASSETS) } : {}),
            ...(this.env.BROWSER ? { launchBrowser: blockBrowser(this.env.BROWSER) } : {}),
            // Kept for the next build; this one names it from its copy already.
            keepName: (key, id, name) => {
              const named = namedIn(readNotebookList(this.blobs), key, id, name);
              if (named) writeNotebookList(this.blobs, named);
            },
          });
    return this.built;
  }

  private basics() {
    const basics = readBasics(this.env);
    if ('problem' in basics) throw new Error(basics.problem);
    return basics;
  }

  /** A way to ask GitHub about `repository`: with `token`, or as the App. */
  private github(
    repository: string,
    token: string | null,
  ): GitHubCall | { readonly problem: string } {
    const api = this.basics().api;
    if (token) return { api, fetch: workerFetch, token: () => Promise.resolve(token) };
    const tokens = this.appTokens();
    if (!tokens) return { problem: 'Set up the relay’s GitHub App first.' };
    return { api, fetch: workerFetch, token: () => tokens.token(repository) };
  }

  override fetch(request: Request): Promise<Response> {
    const relay = this.relay();
    if ('problem' in relay) {
      return Promise.resolve(mcpRefusal(503, relay.problem));
    }
    return relay.handle(request);
  }

  override async alarm(): Promise<void> {
    const relay = this.relay();
    if (!('problem' in relay)) await relay.alarm();
  }

  summary(): Promise<AppSummary | null> {
    const app = readApp(this.blobs);
    return Promise.resolve(app ? summaryOf(app) : null);
  }

  signIn(): Promise<{ clientId: string; clientSecret: string } | null> {
    const app = readApp(this.blobs);
    return Promise.resolve(app ? { clientId: app.clientId, clientSecret: app.clientSecret } : null);
  }

  keepApp(app: StoredApp): Promise<'kept' | 'exists'> {
    const outcome = keepApp(this.blobs, app);
    if (outcome === 'kept') this.built = null;
    return Promise.resolve(outcome);
  }

  repositories(): Promise<readonly string[]> {
    const relay = this.relay();
    return Promise.resolve('problem' in relay ? [] : relay.repositories());
  }

  async notebooks(): Promise<readonly NotebookRow[]> {
    const relay = this.relay();
    return 'problem' in relay ? [] : relay.rows();
  }

  /** Where the App can be installed on more repositories, or null without an App. */
  installUrl(): Promise<string | null> {
    const app = readApp(this.blobs);
    return Promise.resolve(app ? `${app.htmlUrl.replace(/\/+$/, '')}/installations/new` : null);
  }

  private browse(): GitHubBrowse {
    return new GitHubBrowse({
      api: this.basics().api,
      // Workers take only `follow` or `manual`: a redirect comes back as an answer GitHubBrowse
      // refuses, so the token is still never carried to it.
      fetch: (url, init) => fetch(url, { ...init, redirect: 'manual' }),
    });
  }

  private appTokens(): AppTokens | null {
    const app = readApp(this.blobs);
    if (!app) return null;
    return new AppTokens({
      app: credentialsOf(app),
      api: this.basics().api,
      fetch: workerFetch,
    });
  }

  private bridge(): AddBridge {
    const basics = this.basics();
    const app = readApp(this.blobs);
    return new AddBridge({
      blobs: this.blobs,
      api: basics.api,
      web: basics.web,
      owner: basics.owner,
      browse: this.browse(),
      app: this.appTokens(),
      client: app ? { id: app.clientId, secret: app.clientSecret } : null,
      rows: () => this.notebooks(),
      changed: () => {
        this.built = null;
      },
      fetch: workerFetch,
    });
  }

  /**
   * One of Add Notebook's bridge calls (A1701), as the page's `DesktopGit` makes it: the answer
   * in the bridge's shape, or null for a call it may not make.
   */
  async addCall(name: string, args: readonly unknown[]): Promise<unknown> {
    // The app in a browser's Remove… and Replace Token… (PEN-201): the Notebooks page's own.
    if (name === 'removeNotebook' || name === 'setToken') return this.appListCall(name, args);
    if (!ADD_CALLS.has(name)) return null;
    const bridge = this.bridge() as unknown as Record<string, (...each: unknown[]) => unknown>;
    return (await bridge[name]!.apply(bridge, args as unknown[])) ?? null;
  }

  /** Remove… and Replace Token… from the app in a browser, in the Mac bridge's answers. */
  private async appListCall(
    name: 'removeNotebook' | 'setToken',
    args: readonly unknown[],
  ): Promise<unknown> {
    const [key, token] = args;
    if (typeof key !== 'string') return null;
    if (name === 'removeNotebook') {
      const id = (await this.notebooks()).find((each) => each.key === key)?.id ?? key;
      const removed = await this.remove(key);
      return 'problem' in removed
        ? refusal('relay', removed.problem)
        : { ok: true, value: { notebookId: id } };
    }
    if (typeof token !== 'string' || !token.trim()) {
      return refusal('relay', 'A notebook on this relay needs a token, or the relay’s GitHub App.');
    }
    const replaced = await this.replaceToken(key, token.trim());
    return 'problem' in replaced ? refusal('relay', replaced.problem) : { ok: true, value: null };
  }

  /** One git call from the app in a browser (PEN-198), for the notebook at `key`. */
  gitCall(key: string, body: Uint8Array): Promise<BrowserGitAnswer> {
    this.browserGit ??= new BrowserGit({
      api: this.basics().api,
      notebooks: () => readNotebookList(this.blobs),
      app: () => this.appTokens(),
      author: () => this.bridge().identity(),
      fetch: workerFetch,
    });
    return this.browserGit.call(key, body);
  }

  private writers(): BrowserWriters {
    return new BrowserWriters(this.blobs, async (session) =>
      Boolean(await this.env.OAUTH_KV.get(`session:${session}`)),
    );
  }

  /** A writer call from the app in a browser (PEN-199), for a notebook the relay serves. */
  writerCall(key: string, who: Borrower, call: WriterCall): Promise<WriterAnswer> {
    if (!readNotebookList(this.blobs).some((each) => placeKey(each) === key)) {
      return Promise.resolve(refusal('not_found', 'This relay doesn’t serve that notebook.'));
    }
    return this.writers().call(key, who, call);
  }

  /** A browser signed out (PEN-199): a shared computer's writers go back, a kept one's go. */
  signedOut(session: string, browser: string | null): Promise<void> {
    const writers = this.writers();
    writers.release(session);
    if (browser) writers.forget(browser);
    return Promise.resolve();
  }

  /** A call from a kept browser's page to its usage record (PEN-203), in its own object. */
  analyticsCall(call: AnalyticsCall, context: BrowserContext): Promise<unknown> {
    return this.analytics().call(call, context);
  }

  /** The browser signed out: its usage record goes (what it sent stays until Delete My Shared Data). */
  forgetAnalytics(): Promise<void> {
    return this.analytics().forget();
  }

  private analytics(): BrowserAnalytics {
    this.browserAnalytics ??= new BrowserAnalytics({
      storage: this.ctx.storage,
      blobs: this.blobs,
      env: { PENMOSS_ANALYTICS_URL: this.env.PENMOSS_ANALYTICS_URL },
      deployed: relayVersion !== 'development',
      version: appRelease,
    });
    return this.browserAnalytics;
  }

  /** The owner's sign-in to the relay, kept for Create New Repo (A1701). */
  keepOwnerToken(token: OwnerToken): Promise<void> {
    keepOwnerToken(this.blobs, token);
    return Promise.resolve();
  }

  async remove(key: string): Promise<Answer<{ name: string }>> {
    const list = readNotebookList(this.blobs);
    const gone = list.find((each) => placeKey(each) === key);
    if (!gone) return { problem: 'It isn’t served any more.' };
    const relay = this.relay();
    if (!('problem' in relay)) {
      try {
        await relay.flush(key);
      } catch (error) {
        return {
          problem: `Its edits couldn’t be pushed, so it stays: ${error instanceof Error ? error.message : String(error)} Try again once GitHub answers.`,
        };
      }
    }
    writeNotebookList(
      this.blobs,
      list.filter((each) => each !== gone),
    );
    new PrefixedBlobs(this.blobs, prefixOf(gone)).clear();
    this.writers().dropNotebook(key);
    this.built = null;
    return { name: gone.repository };
  }

  async ownPlugins(key: string): Promise<readonly string[] | null> {
    const relay = this.relay();
    return 'problem' in relay ? null : relay.ownPlugins(key);
  }

  /** Turns a notebook's own plugins on or off for Claude (PEN-296 T5). */
  setPlugins(key: string, on: boolean): Promise<Answer<{ name: string }>> {
    const list = readNotebookList(this.blobs);
    const notebook = list.find((each) => placeKey(each) === key);
    if (!notebook) return Promise.resolve({ problem: 'This relay doesn’t serve that notebook.' });
    writeNotebookList(
      this.blobs,
      list.map((each) => {
        if (each !== notebook) return each;
        if (on) return { ...each, plugins: true as const };
        const rest = { ...each };
        delete rest.plugins;
        return rest;
      }),
    );
    this.built = null;
    return Promise.resolve({ name: notebook.repository });
  }

  async replaceToken(key: string, token: string): Promise<Answer<{ name: string }>> {
    const list = readNotebookList(this.blobs);
    const notebook = list.find((each) => placeKey(each) === key);
    if (!notebook?.token) return { problem: 'It isn’t reached by a token.' };
    if (!token) return { problem: 'Paste the new token.' };
    const github = this.github(notebook.repository, token);
    if ('problem' in github) return github;
    const branches = await branchesOf(github, notebook.repository);
    if ('problem' in branches) return branches;
    writeNotebookList(
      this.blobs,
      list.map((each) => (each === notebook ? { ...each, token } : each)),
    );
    this.built = null;
    return { name: notebook.repository };
  }
}

const mcpHandler = {
  async fetch(request: Request, env: Env, ctx: ExecutionContext & { props?: GrantProps }) {
    const basics = readBasics(env);
    // A grant made for another account (the setting changed since) no longer opens the notes.
    if ('problem' in basics || !sameLogin(ctx.props?.login, basics.owner)) {
      return mcpRefusal(403, 'This grant is not for this relay.');
    }
    return (storeOf(env) as unknown as { fetch(request: Request): Promise<Response> }).fetch(
      request,
    );
  },
};

/** The OAuth servers, one per origin the relay answers on: each one's resource is its own URL. */
const providers = new Map<string, OAuthProvider<Env>>();

function oauth(env: Env, request: Request): OAuthProvider<Env> {
  const origin = (env.RELAY_ORIGIN?.trim() || new URL(request.url).origin).replace(/\/+$/, '');
  let provider = providers.get(origin);
  if (!provider) {
    provider = new OAuthProvider<Env>({
      apiRoute: '/mcp',
      apiHandler: mcpHandler as unknown as ExportedHandler<Env> & {
        fetch: NonNullable<ExportedHandler<Env>['fetch']>;
      },
      defaultHandler: loginHandler,
      authorizeEndpoint: '/authorize',
      tokenEndpoint: '/token',
      clientRegistrationEndpoint: '/register',
      scopesSupported: ['notes'],
      resourceMetadata: { resource: `${origin}/mcp`, resource_name: 'Penmoss' },
    });
    providers.set(origin, provider);
  }
  return provider;
}

/** The app stylesheets shared by the relay's pages, served from `app-dist/relay/app.css`. */
async function relayCssResponse(request: Request, env: Env): Promise<Response> {
  if (!env.ASSETS) return new Response('Relay stylesheet is not built.', { status: 503 });
  const asset = await env.ASSETS.fetch(
    new Request(new URL('/relay/app.css', request.url), { method: 'GET' }),
  );
  if (!asset.ok) return asset;
  const headers = {
    'content-type': 'text/css; charset=utf-8',
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff',
  };
  if (request.method === 'HEAD') {
    await asset.body?.cancel();
    return new Response(null, { status: 200, headers });
  }
  return new Response(asset.body, { status: 200, headers });
}

export default {
  fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const pathname = new URL(request.url).pathname;
    if (request.method === 'GET' || request.method === 'HEAD') {
      const wellKnown = wellKnownResponse(pathname, env);
      if (wellKnown) return Promise.resolve(wellKnown);
      if (pathname === '/relay/app.css') return relayCssResponse(request, env);
    }
    const icon = request.method === 'GET' ? iconResponse(pathname) : null;
    if (icon) return Promise.resolve(icon);
    return oauth(env, request).fetch(request, env, ctx);
  },
} satisfies ExportedHandler<Env>;

/** A file of one of Penmoss's own plugins, from the app's assets (`/app/plugins/`). */
function shippedFileOf(assets: Fetcher) {
  return async (folder: string, path: string): Promise<Uint8Array | null> => {
    if (path.split('/').some((part) => part === '..' || part === '')) return null;
    const url = new URL(`/app/plugins/${folder}/${path}`, 'https://relay.invalid');
    const response = await assets.fetch(new Request(url, { method: 'GET' }));
    if (!response.ok) {
      await response.body?.cancel();
      return null;
    }
    return new Uint8Array(await response.arrayBuffer());
  };
}

/** Browser Rendering's browser for a block, through `@cloudflare/puppeteer`, loaded when used. */
function blockBrowser(binding: BrowserRun): LaunchBlockBrowser {
  return async () => {
    const { default: puppeteer } = await import('@cloudflare/puppeteer');
    return await puppeteer.launch(binding);
  };
}
