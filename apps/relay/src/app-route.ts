/**
 * The whole Penmoss app at `/app` (PEN-200, A1710): the web app's files, built for a relay
 * (`vite build --base /app/`), served as Workers static assets from `app-dist/app/`, only to the
 * owner, signed in. The Worker runs first for every `/app/` path (`run_worker_first`), so nothing
 * of the app reaches anyone who isn't. A path that isn't a file is the app's page, which routes
 * itself.
 *
 * The page's policy is the app's own (apps/web/csp.ts): every call goes to this origin, the
 * relay, which carries git and GitHub for it (A1708). `/app/session` tells the page who is signed
 * in and the session's call token, which every call it makes carries: its git calls
 * (`/app/git/…`), writers (`/app/writer`), usage record (`/app/analytics`) and session.
 */
import { appJson, appRefusal, refusal } from './answers';
import { encodeWire } from '@penmoss/git-notebook';
import { contentSecurityPolicy } from '../../web/csp';
import { FRAME_PATH, frameGrant, frameRoute, GRANT_PATH } from './frames';
import { analyticsCall, osNamed } from './browser-analytics';
import { MAX_CALL_BYTES } from './browser-git';
import { clipRoute } from './clip';
import { isBrowserId, writerCall, type Borrower } from './browser-writers';
import { sameLogin, type RelayBasics } from './config';
import { escape, linkButton, notSetUp, page, para } from './pages';
import {
  callIsOwn,
  clearSessionCookie,
  endSession,
  keepSession,
  readSession,
  type Session,
} from './session';
import { recordOf, storeOf, type LoginEnv } from './store';
import { appBuild, relayVersion } from './version';

/** Where a signed-out visit to the app goes, to come back after signing in. */
const APP_HOME = '/app/';

/**
 * What a home screen asks for to add the app (PEN-204): the manifest and the Moss Pen. They hold
 * nothing of the owner's, and a browser may ask for them without the session's cookie, so they
 * are served signed out too.
 */
export const isInstallFile = (pathname: string): boolean =>
  pathname === '/app/manifest.webmanifest' ||
  pathname === '/app/apple-touch-icon.png' ||
  /^\/app\/icons\/[a-z0-9-]+\.png$/.test(pathname);

/**
 * A shipped plugin's file (PEN-296 P11): its frames, whose origin is opaque and which send no
 * cookie, load them by URL. They are the app's own public files, holding nothing of the owner's,
 * so they are served signed out too, readable from any origin.
 */
const isShippedPluginFile = (pathname: string): boolean =>
  /^\/app\/plugins\/[a-z0-9-]+\/[A-Za-z0-9_./-]+$/.test(pathname) && !pathname.includes('..');

/** Whether `next`, from a sign-in, is a place in the app to come back to (preserving query and #fragment, PEN-351). */
export const isAppPath = (next: unknown): next is string =>
  typeof next === 'string' &&
  /^\/app\/[A-Za-z0-9/_.-]*(?:\?[A-Za-z0-9_=&.%+-]*)?(?:#[A-Za-z0-9_.\-~%+-]*)?$/.test(next) &&
  !next.includes('..');

const HEADERS = {
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'no-referrer',
  'x-frame-options': 'DENY',
};

/** The app's files, for the owner signed in; `assets` is the Worker's static assets. */
export async function appFiles(
  request: Request,
  assets: Fetcher | undefined,
  owner: string,
): Promise<Response> {
  const url = new URL(request.url);
  if (!assets) {
    return page(
      503,
      'The App Isn’t in This Relay',
      para(
        `This relay was deployed without the Penmoss app. Deploy it again from <code>htxryan/penmoss-relay</code>, or ask ${escape(owner)}.`,
      ) + linkButton('/notebooks', 'Notebooks'),
    );
  }
  const last = url.pathname.split('/').pop() ?? '';
  let response = await assets.fetch(new Request(url, { method: 'GET' }));
  // A path in the app that isn't a file: the app's page, which routes itself.
  if (response.status === 404 && !last.includes('.')) {
    await response.body?.cancel();
    response = await assets.fetch(new Request(new URL('/app/index.html', url), { method: 'GET' }));
  }
  if (!response.ok) {
    await response.body?.cancel();
    return page(404, 'Not Found', para('Nothing here.'));
  }
  const headers = new Headers(response.headers);
  for (const [name, value] of Object.entries(HEADERS)) headers.set(name, value);
  if (isShippedPluginFile(url.pathname)) headers.set('access-control-allow-origin', '*');
  const html = (headers.get('content-type') ?? '').startsWith('text/html');
  if (html) {
    headers.set('content-security-policy', contentSecurityPolicy());
    headers.set('cache-control', 'no-store');
  } else if (url.pathname.startsWith('/app/assets/')) {
    // Vite names each built file by its content.
    headers.set('cache-control', 'public, max-age=31536000, immutable');
  }
  return new Response(request.method === 'HEAD' ? null : response.body, {
    status: 200,
    headers,
  });
}

/** `/app/session`: who is signed in, and the session's call token, for the page's calls. */
function sessionAnswer(
  session: Session,
  origin: string,
  screenshots: boolean,
  cookie: string | null = null,
): Response {
  return Response.json(
    {
      login: session.login,
      csrf: session.csrf,
      mode: session.mode ?? null,
      relay: origin,
      version: relayVersion,
      app: appBuild,
      // Whether the relay can draw a clip's page (Browser Rendering, PEN-213): Save Screenshot.
      screenshots,
    },
    {
      headers: {
        'cache-control': 'no-store',
        ...HEADERS,
        ...(cookie ? { 'set-cookie': cookie } : {}),
      },
    },
  );
}

/** A body for the app's git calls: the refusal in the wire's shape, so the page reads it alike. */
const gitRefusal = (status: number, code: string, message: string) =>
  new Response(encodeWire(refusal(code, message)), {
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
/** `POST /app/frame-grant`: a plugin frame's grant, signed for the owner's page (PEN-296 T3). */
async function frameGrantRoute(
  request: Request,
  url: URL,
  env: LoginEnv,
  basics: RelayBasics,
): Promise<Response> {
  const session = await readSession(env.OAUTH_KV, request);
  if (!session || !sameLogin(session.login, basics.owner)) {
    return appRefusal(401, 'signed_out', 'Sign in to this relay again.');
  }
  if (!callIsOwn(request, session)) {
    return appRefusal(403, 'not_own', 'This call isn’t from this relay’s page.');
  }
  return frameGrant(request, url, env.OAUTH_KV);
}

async function writerRoute(
  request: Request,
  env: LoginEnv,
  basics: RelayBasics,
): Promise<Response> {
  const session = await readSession(env.OAUTH_KV, request);
  if (!session || !sameLogin(session.login, basics.owner)) {
    return appRefusal(401, 'signed_out', 'Sign in to this relay again.');
  }
  if (!callIsOwn(request, session)) {
    return appRefusal(403, 'not_own', 'This call isn’t from this relay’s page.');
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
    return appRefusal(400, 'invalid_request', 'Not a writer call.');
  }
  const who: Borrower = isBrowserId(browser)
    ? { kind: 'kept', browser }
    : { kind: 'shared', session: session.id };
  const answer = await storeOf(env).writerCall(body.notebook, who, call);
  return appJson(answer.ok ? 200 : 404, answer);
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
  if (!session || !sameLogin(session.login, basics.owner)) {
    return appRefusal(401, 'signed_out', 'Sign in again.');
  }
  if (!callIsOwn(request, session)) {
    return appRefusal(403, 'not_own', 'Not from this page.');
  }
  if (session.mode !== 'kept') {
    return appRefusal(403, 'shared', 'A shared computer keeps no usage record.');
  }
  const body = (await request.json().catch(() => null)) as {
    browser?: unknown;
    os?: unknown;
    call?: unknown;
  } | null;
  const call = analyticsCall(body?.call);
  if (!call || !isBrowserId(body?.browser)) {
    return appRefusal(400, 'invalid_request', 'Not a call.');
  }
  // Global Privacy Control or Do Not Track keeps the record here, as DO_NOT_TRACK on a Mac.
  const optedOut = request.headers.get('sec-gpc') === '1' || request.headers.get('dnt') === '1';
  const value = await recordOf(env, body.browser).analyticsCall(call, {
    os: osNamed(body.os),
    optedOut,
  });
  return appJson(200, { ok: true, value });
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
    appJson(status, body, cookie ? { 'set-cookie': cookie } : {});
  const session = await readSession(env.OAUTH_KV, request);
  if (!session || !sameLogin(session.login, basics.owner)) {
    return appRefusal(401, 'signed_out', 'Sign in again.');
  }
  if (url.pathname === '/app/session/away') {
    const token = await request.text();
    if (session.mode !== 'shared' || token !== session.csrf || !sameSite(request)) {
      return appRefusal(403, 'not_own', 'Not from this page.');
    }
    await keepSession(env.OAUTH_KV, session, 'shared', true);
    return json(200, { ok: true });
  }
  if (!callIsOwn(request, session)) {
    return appRefusal(403, 'not_own', 'Not from this page.');
  }
  const body = (await request.json().catch(() => null)) as {
    mode?: unknown;
    browser?: unknown;
  } | null;
  if (url.pathname === '/app/session') {
    const mode = body?.mode;
    if (mode !== 'kept' && mode !== 'shared') {
      return appRefusal(400, 'invalid_request', 'No mode.');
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
export async function appRoute(
  request: Request,
  url: URL,
  env: LoginEnv,
  basics: RelayBasics,
): Promise<Response | null> {
  if (url.pathname === FRAME_PATH) {
    return request.method === 'GET' || request.method === 'HEAD'
      ? frameRoute(request, env.OAUTH_KV)
      : null;
  }
  if (url.pathname === GRANT_PATH) {
    return request.method === 'POST' ? frameGrantRoute(request, url, env, basics) : null;
  }
  if (url.pathname.startsWith('/app/git/')) {
    return request.method === 'POST' ? gitCall(request, url, env, basics) : null;
  }
  if (url.pathname === '/app/writer') {
    return request.method === 'POST' ? writerRoute(request, env, basics) : null;
  }
  if (url.pathname.startsWith('/app/clip/')) {
    return request.method === 'POST' ? clipRoute(request, url, env, basics) : null;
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
      return appRefusal(401, 'signed_out', 'Sign in to this relay again.');
    }
    // Each visit renews it: a kept browser's for 30 days, a shared one's for 5 minutes (A1712).
    const renewed = owner.mode ? await keepSession(env.OAUTH_KV, owner, owner.mode) : null;
    return sessionAnswer(owner, url.origin, Boolean(env.BROWSER), renewed);
  }
  if (!owner && (isInstallFile(url.pathname) || isShippedPluginFile(url.pathname)))
    return appFiles(request, env.ASSETS, basics.owner);
  if (!owner) {
    if (!(await storeOf(env).summary())) return notSetUp();
    // A file the page asks for, signed out: nothing to come back to.
    const backTarget = url.pathname + url.search;
    const back = isAppPath(backTarget) && !url.pathname.startsWith('/app/assets/');
    const location = `/sign-in?next=${encodeURIComponent(back ? backTarget : APP_HOME)}`;
    return new Response(null, {
      status: 302,
      headers: { location, 'cache-control': 'no-store' },
    });
  }
  return appFiles(request, env.ASSETS, basics.owner);
}
