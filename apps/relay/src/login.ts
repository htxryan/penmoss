/**
 * The relay's pages and sign-in (T55, PEN-193). claude.ai's custom connectors expect an OAuth 2.1
 * server, which is `@cloudflare/workers-oauth-provider`; this handler is everything else it
 * serves:
 *
 * - `/setup` makes the relay's GitHub App (setup.ts); nothing else works before it.
 * - claude.ai's sign-in (`/authorize`): granted only when the connector's redirect goes to an
 *   allowed host (claude.ai by default) and the person signs in with GitHub as the owner.
 * - The owner's own pages (`/sign-in`, `/notebooks`, `/sign-out`), with a session (session.ts).
 *
 * Both sign-ins go through the stored App's web flow and come back to `/callback`. They ask for no
 * scopes: only who the person is. Anything refused gets a page saying why.
 */
import type { AuthRequest, OAuthHelpers } from '@cloudflare/workers-oauth-provider';
import type { AppSummary, StoredApp } from './app';
import {
  readBasics,
  redirectAllowed,
  sameLogin,
  type RelayBasics,
  type RelaySettings,
} from './config';
import { notebooksRoute, type NotebooksStore } from './notebooks';
import {
  analyticsCall,
  osNamed,
  type AnalyticsCall,
  type BrowserContext,
} from './browser-analytics';
import { MAX_CALL_BYTES, type BrowserGitAnswer } from './browser-git';
import {
  isBrowserId,
  writerCall,
  type Borrower,
  type WriterAnswer,
  type WriterCall,
} from './browser-writers';
import { buttonForm, escape, linkButton, page, para } from './pages';
import { encodeWire } from '@penmoss/git-notebook';
import {
  callIsOwn,
  clearSessionCookie,
  cookie,
  endSession,
  formIsOwn,
  keepSession,
  randomId,
  readSession,
  sessionCookie,
  setCookie,
  startSession,
} from './session';
import { setupPage } from './setup';
import { APP_HOME, appFiles, isAppPath, isInstallFile, sessionAnswer } from './app-route';
import { ownerTokenFrom, type OwnerToken } from './github-auth';

/** What the Worker asks of the relay's Durable Object. */
export interface RelayStore extends NotebooksStore {
  keepOwnerToken(token: OwnerToken): Promise<void>;
  summary(): Promise<AppSummary | null>;
  /** The App's client id and secret, for a sign-in; null before setup. */
  signIn(): Promise<{ readonly clientId: string; readonly clientSecret: string } | null>;
  keepApp(app: StoredApp): Promise<'kept' | 'exists'>;
  /** One git call from the app in a browser (PEN-198). */
  gitCall(key: string, body: Uint8Array): Promise<BrowserGitAnswer>;
  /** A writer call from the app in a browser (PEN-199). */
  writerCall(key: string, who: Borrower, call: WriterCall): Promise<WriterAnswer>;
  /** A browser signed out (PEN-199): its session's writers go back, a kept browser's go. */
  signedOut(session: string, browser: string | null): Promise<void>;
}

export interface LoginEnv extends RelaySettings {
  readonly OAUTH_KV: KVNamespace;
  readonly OAUTH_PROVIDER: OAuthHelpers;
  readonly NOTEBOOK: DurableObjectNamespace;
  /** The app's files (PEN-200, A1710): Workers static assets, absent in a relay built without. */
  readonly ASSETS?: Fetcher;
}

/** What a grant carries to the MCP endpoint. */
export interface GrantProps {
  readonly login: string;
}

const PENDING_TTL_S = 600;
const STATE_COOKIE = 'penmoss_relay_state';
const ID = /^[0-9a-f]{48}$/;

/** The one Durable Object: the notebooks, and the relay's settings. */
export const storeOf = (env: LoginEnv) =>
  env.NOTEBOOK.get(env.NOTEBOOK.idFromName('notebook')) as unknown as RelayStore;

/** A kept browser's usage record (PEN-203, A1713): an object of its own. */
interface BrowserRecord {
  analyticsCall(call: AnalyticsCall, context: BrowserContext): Promise<unknown>;
  forgetAnalytics(): Promise<void>;
}

const recordOf = (env: LoginEnv, browser: string) =>
  env.NOTEBOOK.get(env.NOTEBOOK.idFromName(`analytics:${browser}`)) as unknown as BrowserRecord;

/** Where a sign-in started: claude.ai's grant, or the owner's pages. */
type Started =
  | { readonly kind: 'grant'; readonly auth: AuthRequest }
  /** `next`: a place in the app to come back to (PEN-200), else the Notebooks page. */
  | { readonly kind: 'pages'; readonly next?: string };

const notSetUp = () =>
  page(
    503,
    'This Relay Isn’t Set Up',
    para('It needs its GitHub App before anyone can connect.') +
      linkButton('/setup', 'Set Up This Relay', true),
  );

const notTheOwner = (basics: RelayBasics, login: string | undefined) =>
  page(
    403,
    'This Relay Isn’t Yours',
    para(
      `You signed in to GitHub as <b>${escape(login ?? 'unknown')}</b>. This relay belongs to ${escape(basics.owner)}. Sign in as ${escape(basics.owner)}, or deploy a relay of your own.`,
    ),
  );

/** Sends the browser to GitHub's sign-in, the state kept in KV and in this browser's cookie. */
async function toGitHub(
  env: LoginEnv,
  basics: RelayBasics,
  origin: string,
  clientId: string,
  started: Started,
): Promise<Response> {
  const state = randomId();
  await env.OAUTH_KV.put(`state:${state}`, JSON.stringify(started), {
    expirationTtl: PENDING_TTL_S,
  });
  const github = new URL(`${basics.web}/login/oauth/authorize`);
  github.searchParams.set('client_id', clientId);
  github.searchParams.set('redirect_uri', `${origin}/callback`);
  github.searchParams.set('state', state);
  github.searchParams.set('allow_signup', 'false');
  return new Response(null, {
    status: 302,
    headers: {
      location: github.toString(),
      // The state is this browser's: a sign-in started elsewhere cannot finish here.
      'set-cookie': setCookie(STATE_COOKIE, state, '/callback', PENDING_TTL_S),
    },
  });
}

/** A body for the app's git calls: the refusal in the wire's shape, so the page reads it alike. */
const gitRefusal = (status: number, code: string, message: string) =>
  new Response(encodeWire({ ok: false, error: { code, message } }), {
    status,
    headers: GIT_HEADERS,
  });

const GIT_HEADERS = {
  'content-type': 'application/octet-stream',
  'cache-control': 'no-store',
  'x-content-type-options': 'nosniff',
};

/**
 * `/app/git/<notebook>`: one transport call from the app in a browser (PEN-198), only for the
 * owner, signed in, from the relay's own page (the session's call token).
 */
async function gitCall(
  request: Request,
  url: URL,
  env: LoginEnv,
  basics: RelayBasics,
): Promise<Response> {
  const session = await readSession(env.OAUTH_KV, request);
  if (!session || !sameLogin(session.login, basics.owner)) {
    return gitRefusal(401, 'signed_out', 'Sign in to this relay again.');
  }
  if (!callIsOwn(request, session)) {
    return gitRefusal(403, 'not_own', 'This call isn’t from this relay’s page.');
  }
  const length = Number(request.headers.get('content-length') ?? '0');
  if (length > MAX_CALL_BYTES) return gitRefusal(413, 'too_large', 'That change is too big.');
  let key: string;
  try {
    key = decodeURIComponent(url.pathname.slice('/app/git/'.length));
  } catch {
    return gitRefusal(404, 'not_found', 'This relay doesn’t serve that notebook.');
  }
  const body = new Uint8Array(await request.arrayBuffer());
  if (body.byteLength > MAX_CALL_BYTES) {
    return gitRefusal(413, 'too_large', 'That change is too big.');
  }
  const answer = await storeOf(env).gitCall(key, body);
  return new Response(answer.body, { status: answer.status, headers: GIT_HEADERS });
}

/**
 * `/app/writer`: a browser's writer secret and record (PEN-199), as the Mac keeps them in the
 * Keychain. `{ notebook, browser?, call }`: a kept browser names itself; a shared computer is its
 * session.
 */
async function writerRoute(
  request: Request,
  env: LoginEnv,
  basics: RelayBasics,
): Promise<Response> {
  const session = await readSession(env.OAUTH_KV, request);
  const json = (status: number, body: WriterAnswer) =>
    Response.json(body, { status, headers: { 'cache-control': 'no-store' } });
  if (!session || !sameLogin(session.login, basics.owner)) {
    return json(401, {
      ok: false,
      error: { code: 'signed_out', message: 'Sign in to this relay again.' },
    });
  }
  if (!callIsOwn(request, session)) {
    return json(403, {
      ok: false,
      error: { code: 'not_own', message: 'This call isn’t from this relay’s page.' },
    });
  }
  const body = (await request.json().catch(() => null)) as {
    notebook?: unknown;
    browser?: unknown;
    call?: unknown;
  } | null;
  const call = writerCall(body?.call);
  const browser = body?.browser;
  if (
    !call ||
    typeof body?.notebook !== 'string' ||
    (browser !== undefined && browser !== null && !isBrowserId(browser))
  ) {
    return json(400, {
      ok: false,
      error: { code: 'invalid_request', message: 'Not a writer call.' },
    });
  }
  const who: Borrower = isBrowserId(browser)
    ? { kind: 'kept', browser }
    : { kind: 'shared', session: session.id };
  const answer = await storeOf(env).writerCall(body.notebook, who, call);
  return json(answer.ok ? 200 : 404, answer);
}

/**
 * `/app/analytics`: a kept browser's usage record (PEN-203, A1713), `{ browser, os, call }`. A
 * shared computer records nothing, so it has none to ask.
 */
async function analyticsRoute(
  request: Request,
  env: LoginEnv,
  basics: RelayBasics,
): Promise<Response> {
  const session = await readSession(env.OAUTH_KV, request);
  const json = (status: number, body: unknown) =>
    Response.json(body, { status, headers: { 'cache-control': 'no-store' } });
  if (!session || !sameLogin(session.login, basics.owner)) {
    return json(401, { ok: false, error: { code: 'signed_out', message: 'Sign in again.' } });
  }
  if (!callIsOwn(request, session)) {
    return json(403, { ok: false, error: { code: 'not_own', message: 'Not from this page.' } });
  }
  if (session.mode !== 'kept') {
    return json(403, {
      ok: false,
      error: { code: 'shared', message: 'A shared computer keeps no usage record.' },
    });
  }
  const body = (await request.json().catch(() => null)) as {
    browser?: unknown;
    os?: unknown;
    call?: unknown;
  } | null;
  const call = analyticsCall(body?.call);
  if (!call || !isBrowserId(body?.browser)) {
    return json(400, { ok: false, error: { code: 'invalid_request', message: 'Not a call.' } });
  }
  // Global Privacy Control or Do Not Track keeps the record here, as DO_NOT_TRACK on a Mac.
  const optedOut = request.headers.get('sec-gpc') === '1' || request.headers.get('dnt') === '1';
  const value = await recordOf(env, body.browser).analyticsCall(call, {
    os: osNamed(body.os),
    optedOut,
  });
  return json(200, { ok: true, value });
}

const APP_SESSION_CALLS = new Set(['/app/session', '/app/session/away', '/app/sign-out']);

/**
 * The app in a browser's session (PEN-202, A1712):
 *
 * - `POST /app/session` `{ mode }`: Is This Your Computer?'s answer, `kept` or `shared`.
 * - `POST /app/session/away`, a beacon as a shared computer's tab goes (its body the call token,
 *   which a beacon can't send as a header): the session lasts a minute more, for a reload.
 * - `POST /app/sign-out` `{ browser? }`: Sign Out…, which forgets the browser's writers too.
 */
async function appSessionCall(
  request: Request,
  url: URL,
  env: LoginEnv,
  basics: RelayBasics,
): Promise<Response> {
  const json = (status: number, body: unknown, cookie?: string) =>
    Response.json(body, {
      status,
      headers: { 'cache-control': 'no-store', ...(cookie ? { 'set-cookie': cookie } : {}) },
    });
  const session = await readSession(env.OAUTH_KV, request);
  if (!session || !sameLogin(session.login, basics.owner)) {
    return json(401, { ok: false, error: { code: 'signed_out', message: 'Sign in again.' } });
  }
  if (url.pathname === '/app/session/away') {
    const token = await request.text();
    if (session.mode !== 'shared' || token !== session.csrf || !sameSite(request)) {
      return json(403, { ok: false });
    }
    await keepSession(env.OAUTH_KV, session, 'shared', true);
    return json(200, { ok: true });
  }
  if (!callIsOwn(request, session)) {
    return json(403, { ok: false, error: { code: 'not_own', message: 'Not from this page.' } });
  }
  const body = (await request.json().catch(() => null)) as {
    mode?: unknown;
    browser?: unknown;
  } | null;
  if (url.pathname === '/app/session') {
    const mode = body?.mode;
    if (mode !== 'kept' && mode !== 'shared') {
      return json(400, { ok: false, error: { code: 'invalid_request', message: 'No mode.' } });
    }
    return json(200, { ok: true }, await keepSession(env.OAUTH_KV, session, mode));
  }
  const browser = isBrowserId(body?.browser) ? body.browser : null;
  await storeOf(env).signedOut(session.id, browser);
  if (browser) await recordOf(env, browser).forgetAnalytics();
  await endSession(env.OAUTH_KV, session);
  return json(200, { ok: true }, clearSessionCookie());
}

/** A beacon from this relay's page: no other site's (`Sec-Fetch-Site`, when the browser says). */
const sameSite = (request: Request) => {
  const site = request.headers.get('sec-fetch-site');
  return site === null || site === 'same-origin';
};

/**
 * Everything under `/app` (PEN-200): the app's files and its calls, only for the owner, signed in.
 * Null for a method the path doesn't take.
 */
async function appRoute(
  request: Request,
  url: URL,
  env: LoginEnv,
  basics: RelayBasics,
): Promise<Response | null> {
  if (url.pathname.startsWith('/app/git/')) {
    return request.method === 'POST' ? gitCall(request, url, env, basics) : null;
  }
  if (url.pathname === '/app/writer') {
    return request.method === 'POST' ? writerRoute(request, env, basics) : null;
  }
  if (url.pathname === '/app/analytics') {
    return request.method === 'POST' ? analyticsRoute(request, env, basics) : null;
  }
  if (request.method === 'POST' && APP_SESSION_CALLS.has(url.pathname)) {
    return appSessionCall(request, url, env, basics);
  }
  if (request.method !== 'GET' && request.method !== 'HEAD') return null;
  if (url.pathname === '/app') {
    return new Response(null, { status: 301, headers: { location: APP_HOME + url.search } });
  }
  const session = await readSession(env.OAUTH_KV, request);
  const owner = session && sameLogin(session.login, basics.owner) ? session : null;
  if (url.pathname === '/app/session') {
    if (!owner) {
      return Response.json(
        { ok: false, error: { code: 'signed_out', message: 'Sign in to this relay again.' } },
        { status: 401, headers: { 'cache-control': 'no-store' } },
      );
    }
    // Each visit renews it: a kept browser's for 30 days, a shared one's for 5 minutes (A1712).
    const renewed = owner.mode ? await keepSession(env.OAUTH_KV, owner, owner.mode) : null;
    return sessionAnswer(owner, url.origin, renewed);
  }
  if (!owner && isInstallFile(url.pathname)) return appFiles(request, env.ASSETS, basics.owner);
  if (!owner) {
    if (!(await storeOf(env).summary())) return notSetUp();
    // A file the page asks for, signed out: nothing to come back to.
    const back = isAppPath(url.pathname) && !url.pathname.startsWith('/app/assets/');
    const location = `/sign-in?next=${encodeURIComponent(back ? url.pathname : APP_HOME)}`;
    return new Response(null, {
      status: 302,
      headers: { location, 'cache-control': 'no-store' },
    });
  }
  return appFiles(request, env.ASSETS, basics.owner);
}

export const loginHandler = {
  async fetch(request: Request, env: LoginEnv): Promise<Response> {
    const url = new URL(request.url);
    const basics = readBasics(env);
    if ('problem' in basics) {
      return page(503, 'This Relay Isn’t Set Up', para(escape(basics.problem)));
    }
    const store = storeOf(env);

    if (url.pathname === '/') {
      const app = await store.summary();
      return page(
        200,
        'Penmoss Relay',
        para(
          `This relay lets Claude read and write ${escape(basics.owner)}’s Penmoss notebooks. In Claude, add <code>${escape(url.origin)}/mcp</code> as a custom connector.`,
        ) +
          (app
            ? linkButton('/notebooks', 'Notebooks', true)
            : linkButton('/setup', 'Set Up This Relay', true)),
      );
    }

    if (url.pathname === '/setup' && request.method === 'GET') {
      return setupPage(request, basics, store, env.OAUTH_KV);
    }

    if (url.pathname === '/authorize' && request.method === 'GET') {
      const signIn = await store.signIn();
      if (!signIn) return notSetUp();
      let auth: AuthRequest;
      try {
        auth = await env.OAUTH_PROVIDER.parseAuthRequest(request);
      } catch (error) {
        return page(400, 'Not a Sign-In Request', para(escape(String(error))));
      }
      const client = await env.OAUTH_PROVIDER.lookupClient(auth.clientId);
      if (!client)
        return page(400, 'Unknown App', para('This app is not registered with the relay.'));
      if (!redirectAllowed(auth.redirectUri, basics.redirectHosts)) {
        return page(
          403,
          'This App Can’t Connect',
          para(
            `The relay connects only to ${escape(basics.redirectHosts.join(', '))}. This request would send access to <code>${escape(auth.redirectUri)}</code>.`,
          ),
        );
      }
      const id = randomId();
      await env.OAUTH_KV.put(`pending:${id}`, JSON.stringify(auth), {
        expirationTtl: PENDING_TTL_S,
      });
      const name = client.clientName ?? new URL(auth.redirectUri).hostname;
      const repositories = await store.repositories();
      // A browser applies form-action to every redirect the form leads to. When GitHub has
      // already authorized the app it redirects straight back, so the chain runs form → GitHub →
      // /callback → claude.ai without a new navigation, and the last hop must be allowed too.
      const formAction = [
        basics.web,
        ...basics.redirectHosts.flatMap((host) => [`https://${host}`, `https://*.${host}`]),
      ];
      const where = repositories.length
        ? repositories.map((repository) => `<code>${escape(repository)}</code>`).join(', ')
        : 'the notebooks this relay serves';
      return page(
        200,
        `Connect ${name} to Your Notes?`,
        para(
          `<b>${escape(name)}</b> (${escape(new URL(auth.redirectUri).hostname)}) will be able to read, create and edit notes in ${where}. Its edits are committed as the agent “${escape(basics.agentLabel)}”.`,
        ) + buttonForm('/authorize', 'Continue with GitHub', { pending: id }, { primary: true }),
        { formAction },
      );
    }

    if (url.pathname === '/authorize' && request.method === 'POST') {
      const signIn = await store.signIn();
      if (!signIn) return notSetUp();
      const form = await request.formData();
      const given = form.get('pending');
      const pending = typeof given === 'string' ? given : '';
      const auth = ID.test(pending) ? await env.OAUTH_KV.get(`pending:${pending}`) : null;
      if (!auth) return page(400, 'This Sign-In Expired', para('Start again from Claude.'));
      await env.OAUTH_KV.delete(`pending:${pending}`);
      return toGitHub(env, basics, url.origin, signIn.clientId, {
        kind: 'grant',
        auth: JSON.parse(auth) as AuthRequest,
      });
    }

    if (url.pathname === '/sign-in' && request.method === 'GET') {
      const signIn = await store.signIn();
      if (!signIn) return notSetUp();
      const next = url.searchParams.get('next');
      return toGitHub(env, basics, url.origin, signIn.clientId, {
        kind: 'pages',
        ...(isAppPath(next) ? { next } : {}),
      });
    }

    if (url.pathname === '/callback' && request.method === 'GET') {
      const signIn = await store.signIn();
      if (!signIn) return notSetUp();
      const state = url.searchParams.get('state') ?? '';
      const code = url.searchParams.get('code') ?? '';
      const stored = ID.test(state) ? await env.OAUTH_KV.get(`state:${state}`) : null;
      if (!stored || !code || cookie(request, STATE_COOKIE) !== state) {
        return page(
          400,
          'This Sign-In Expired',
          para('Start again from Claude, or from this relay’s page.'),
        );
      }
      await env.OAUTH_KV.delete(`state:${state}`);
      const started = JSON.parse(stored) as Started;
      const answer = await ownerTokenFrom(
        fetch,
        basics.web,
        {
          client_id: signIn.clientId,
          client_secret: signIn.clientSecret,
          code,
          redirect_uri: `${url.origin}/callback`,
        },
        Date.now(),
      );
      const token = answer?.token;
      if (!token) return page(502, 'GitHub Didn’t Sign You In', para('Start again in a moment.'));
      const user = await fetch(`${basics.api}/user`, {
        headers: {
          authorization: `Bearer ${token}`,
          accept: 'application/vnd.github+json',
          'user-agent': 'penmoss-relay',
        },
      });
      const login = ((await user.json().catch(() => ({}))) as { login?: string }).login;
      const clearState = setCookie(STATE_COOKIE, '', '/callback', 0);
      if (!sameLogin(login, basics.owner)) return notTheOwner(basics, login);
      if (started.kind === 'pages') {
        // Kept for Add Notebook's Create New Repo, made as the owner (A1701).
        await store.keepOwnerToken(answer);
        const session = await startSession(env.OAUTH_KV, login!);
        const back = isAppPath(started.next) ? started.next : '/notebooks';
        const headers = new Headers({ location: back });
        headers.append('set-cookie', clearState);
        headers.append('set-cookie', sessionCookie(session));
        return new Response(null, { status: 302, headers });
      }
      const { redirectTo } = await env.OAUTH_PROVIDER.completeAuthorization({
        request: started.auth,
        userId: basics.owner.toLowerCase(),
        metadata: { login },
        scope: started.auth.scope,
        props: { login: login! } satisfies GrantProps,
      });
      return new Response(null, {
        status: 302,
        headers: { location: redirectTo, 'set-cookie': clearState },
      });
    }

    if (url.pathname === '/app' || url.pathname.startsWith('/app/')) {
      const answered = await appRoute(request, url, env, basics);
      if (answered) return answered;
    }

    if (url.pathname === '/sign-out' || url.pathname.startsWith('/notebooks')) {
      if (!(await store.summary())) return notSetUp();
      const session = await readSession(env.OAUTH_KV, request);
      if (!session || !sameLogin(session.login, basics.owner)) {
        if (request.method !== 'GET') {
          return page(
            403,
            'Sign In First',
            para('Your session ended.') + linkButton('/notebooks', 'Notebooks'),
          );
        }
        return page(
          200,
          'Penmoss Relay',
          para(`Sign in as ${escape(basics.owner)} to manage the notebooks this relay serves.`) +
            linkButton('/sign-in', 'Sign In with GitHub', true),
        );
      }
      if (url.pathname === '/sign-out' && request.method === 'POST') {
        const form = await request.formData();
        if (!formIsOwn(request, form, session)) {
          return page(
            403,
            'This Form Isn’t From This Page',
            para('Open the page again and try once more.') + linkButton('/notebooks', 'Notebooks'),
          );
        }
        await endSession(env.OAUTH_KV, session);
        return new Response(null, {
          status: 303,
          headers: { location: '/notebooks', 'set-cookie': clearSessionCookie() },
        });
      }
      const answered = await notebooksRoute(request, session, store, Date.now());
      if (answered) return answered;
    }

    return page(404, 'Not Found', para('Nothing here.'));
  },
};
