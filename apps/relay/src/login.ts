/**
 * The relay's pages and sign-in (T55, PEN-193). claude.ai's custom connectors expect an OAuth 2.1
 * server, which is `@cloudflare/workers-oauth-provider`; this handler is everything else it
 * serves:
 *
 * - `/setup` makes the relay's GitHub App (setup.ts); nothing else works before it.
 * - claude.ai's sign-in (`/authorize`): granted only when the connector's redirect goes to an
 *   allowed host (claude.ai by default) and the person signs in with GitHub as the owner.
 * - The owner's own pages (`/sign-in`, `/notebooks`, `/sign-out`), with a session (session.ts).
 * - The app in a browser, `/app` and its calls (app-route.ts).
 *
 * Both sign-ins go through the stored App's web flow and come back to `/callback`. They ask for no
 * scopes: only who the person is. Anything refused gets a page saying why.
 */
import { githubInit } from '@penmoss/core/github-rest';
import type { AuthRequest } from '@cloudflare/workers-oauth-provider';
import { isBrowserId } from './browser-writers';
import { readBasics, redirectAllowed, sameLogin, type RelayBasics } from './config';
import {
  canonicalExtensionOrigin,
  extensionIdAllowed,
  extensionRedirectAllowed,
  issueExtensionToken,
  sanitizeExtensionLabel,
} from './extension-auth';
import { notebooksRoute } from './notebooks';
import { buttonForm, escape, linkButton, notSetUp, page, para } from './pages';
import {
  clearSessionCookie,
  cookie,
  endSession,
  formIsOwn,
  randomId,
  readSession,
  sessionCookie,
  setCookie,
  startSession,
} from './session';
import { setupPage } from './setup';
import { appRoute, isAppPath } from './app-route';
import { ownerTokenFrom } from './github-auth';
import { storeOf, type LoginEnv } from './store';

/** What a grant carries to the MCP endpoint. */
export interface GrantProps {
  readonly login: string;
}

const PENDING_TTL_S = 600;
const STATE_COOKIE = 'penmoss_relay_state';
const ID = /^[0-9a-f]{48}$/;

/** Pending browser extension sign-in stored in KV while the owner confirms and visits GitHub. */
interface PendingExtensionAuth {
  readonly extensionId: string;
  readonly origin: string;
  readonly redirectUri: string;
  readonly state: string;
  readonly label: string;
  readonly browser: string | null;
}

/** Where a sign-in started: claude.ai's grant, the owner's pages, or the browser extension. */
type Started =
  | { readonly kind: 'grant'; readonly auth: AuthRequest }
  /** `next`: a place in the app to come back to (PEN-200), else the Notebooks page. */
  | { readonly kind: 'pages'; readonly next?: string }
  | ({ readonly kind: 'extension' } & PendingExtensionAuth);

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

interface LoginContext {
  readonly request: Request;
  readonly url: URL;
  readonly env: LoginEnv;
  readonly basics: RelayBasics;
  readonly store: ReturnType<typeof storeOf>;
}

async function homeRoute({ url, basics, store }: LoginContext): Promise<Response> {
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

async function authorizeGetRoute({ request, env, basics, store }: LoginContext): Promise<Response> {
  const signIn = await store.signIn();
  if (!signIn) return notSetUp();
  let auth: AuthRequest;
  try {
    auth = await env.OAUTH_PROVIDER.parseAuthRequest(request);
  } catch (error) {
    return page(400, 'Not a Sign-In Request', para(escape(String(error))));
  }
  const client = await env.OAUTH_PROVIDER.lookupClient(auth.clientId);
  if (!client) return page(400, 'Unknown App', para('This app is not registered with the relay.'));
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

async function authorizePostRoute({
  request,
  url,
  env,
  basics,
  store,
}: LoginContext): Promise<Response> {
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

async function extensionAuthorizeGetRoute({
  url,
  env,
  basics,
  store,
}: LoginContext): Promise<Response> {
  const signIn = await store.signIn();
  if (!signIn) return notSetUp();
  const extensionId = (url.searchParams.get('extension_id') ?? '').trim();
  const redirectUri = (url.searchParams.get('redirect_uri') ?? '').trim();
  const state = (url.searchParams.get('state') ?? '').trim();
  const givenOrigin = url.searchParams.get('origin');
  const label = sanitizeExtensionLabel(url.searchParams.get('label'));
  const rawBrowser = url.searchParams.get('browser');
  const browser = isBrowserId(rawBrowser) ? rawBrowser : null;

  if (!extensionId || !redirectUri || state.length < 8 || state.length > 128) {
    return page(
      400,
      'Not a Sign-In Request',
      para('Start sign-in again from the Penmoss browser extension.'),
    );
  }
  if (!extensionIdAllowed(extensionId, basics.allowedExtensionIds)) {
    return page(
      403,
      'This Extension Can’t Connect',
      para(
        `This relay allows only extensions listed in <code>ALLOWED_EXTENSION_IDS</code>. Extension <code>${escape(extensionId)}</code> is not allowed.`,
      ),
    );
  }
  const origin = canonicalExtensionOrigin(extensionId, givenOrigin);
  if (!origin || !(await extensionRedirectAllowed(extensionId, redirectUri))) {
    return page(
      403,
      'This Extension Can’t Connect',
      para(
        `The redirect address <code>${escape(redirectUri)}</code> does not match extension <code>${escape(extensionId)}</code>.`,
      ),
    );
  }
  const id = randomId();
  const pending: PendingExtensionAuth = {
    extensionId: extensionId.toLowerCase(),
    origin,
    redirectUri,
    state,
    label,
    browser,
  };
  await env.OAUTH_KV.put(`pending_ext:${id}`, JSON.stringify(pending), {
    expirationTtl: PENDING_TTL_S,
  });
  const repositories = await store.repositories();
  const where = repositories.length
    ? repositories.map((repository) => `<code>${escape(repository)}</code>`).join(', ')
    : 'the notebooks this relay serves';
  return page(
    200,
    'Connect Penmoss Browser Extension to Your Notes?',
    para(
      `<b>${escape(label)}</b> will be able to read, edit and clip into ${where} when your Mac isn’t around. You can sign it out any time from Settings → This Browser.`,
    ) +
      buttonForm(
        '/app/extension/authorize',
        'Continue with GitHub',
        { pending: id },
        { primary: true },
      ),
    { formAction: [basics.web, new URL(redirectUri).origin] },
  );
}

async function extensionAuthorizePostRoute({
  request,
  url,
  env,
  basics,
  store,
}: LoginContext): Promise<Response> {
  const signIn = await store.signIn();
  if (!signIn) return notSetUp();
  const form = await request.formData();
  const given = form.get('pending');
  const pending = typeof given === 'string' ? given : '';
  const stored = ID.test(pending) ? await env.OAUTH_KV.get(`pending_ext:${pending}`) : null;
  if (!stored) {
    return page(
      400,
      'This Sign-In Expired',
      para('Start again from the Penmoss browser extension.'),
    );
  }
  await env.OAUTH_KV.delete(`pending_ext:${pending}`);
  const auth = JSON.parse(stored) as PendingExtensionAuth;
  return toGitHub(env, basics, url.origin, signIn.clientId, {
    kind: 'extension',
    ...auth,
  });
}

async function signInRoute({ url, env, basics, store }: LoginContext): Promise<Response> {
  const signIn = await store.signIn();
  if (!signIn) return notSetUp();
  const next = url.searchParams.get('next');
  return toGitHub(env, basics, url.origin, signIn.clientId, {
    kind: 'pages',
    ...(isAppPath(next) ? { next } : {}),
  });
}

async function callbackRoute({
  request,
  url,
  env,
  basics,
  store,
}: LoginContext): Promise<Response> {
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
  const user = await fetch(`${basics.api}/user`, githubInit({ userAgent: 'penmoss-relay', token }));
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
  if (started.kind === 'extension') {
    const { token, record } = await issueExtensionToken(env.OAUTH_KV, {
      extensionId: started.extensionId,
      origin: started.origin,
      login: login!,
      label: started.label,
      browser: started.browser,
    });
    const fragment = new URLSearchParams({
      token,
      state: started.state,
      login: login!,
      id: record.id,
    }).toString();
    return new Response(null, {
      status: 302,
      headers: {
        location: `${started.redirectUri}#${fragment}`,
        'set-cookie': clearState,
      },
    });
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

async function notebooksAreaRoute({
  request,
  url,
  env,
  basics,
  store,
}: LoginContext): Promise<Response | null> {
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
  return notebooksRoute(request, session, store, Date.now(), env.ASSETS);
}

type LoginRoute = (ctx: LoginContext) => Promise<Response>;

const LOGIN_ROUTES: Readonly<Record<string, LoginRoute>> = {
  'GET /setup': ({ request, basics, store, env }) =>
    setupPage(request, basics, store, env.OAUTH_KV),
  'GET /authorize': authorizeGetRoute,
  'POST /authorize': authorizePostRoute,
  'GET /app/extension/authorize': extensionAuthorizeGetRoute,
  'POST /app/extension/authorize': extensionAuthorizePostRoute,
  'GET /sign-in': signInRoute,
  'GET /callback': callbackRoute,
};

export const loginHandler = {
  async fetch(request: Request, env: LoginEnv): Promise<Response> {
    const url = new URL(request.url);
    const basics = readBasics(env);
    if ('problem' in basics) {
      return page(503, 'This Relay Isn’t Set Up', para(escape(basics.problem)));
    }
    const ctx: LoginContext = { request, url, env, basics, store: storeOf(env) };
    if (url.pathname === '/') return homeRoute(ctx);

    const exact = LOGIN_ROUTES[`${request.method} ${url.pathname}`];
    if (exact) return exact(ctx);

    if (url.pathname === '/app' || url.pathname.startsWith('/app/')) {
      const answered = await appRoute(request, url, env, basics);
      if (answered) return answered;
    }

    if (url.pathname === '/sign-out' || url.pathname.startsWith('/notebooks')) {
      const answered = await notebooksAreaRoute(ctx);
      if (answered) return answered;
    }

    return page(404, 'Not Found', para('Nothing here.'));
  },
};
