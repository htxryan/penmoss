/**
 * The whole Penmoss app at `/app` (PEN-200, A1710): the web app's files, built for a relay
 * (`vite build --base /app/`), served as Workers static assets from `app-dist/app/`, only to the
 * owner, signed in. The Worker runs first for every `/app/` path (`run_worker_first`), so nothing
 * of the app reaches anyone who isn't. A path that isn't a file is the app's page, which routes
 * itself.
 *
 * The page's policy is the app's own (apps/web/csp.ts): every call goes to this origin, the
 * relay, which carries git and GitHub for it (A1708). `/app/session` tells the page who is signed
 * in and the session's call token, which every call it makes carries.
 */
import { contentSecurityPolicy } from '../../web/csp';
import { escape, linkButton, page, para } from './pages';
import type { Session } from './session';
import { appBuild, relayVersion } from './version';

/** Where a signed-out visit to the app goes, to come back after signing in. */
export const APP_HOME = '/app/';

/**
 * What a home screen asks for to add the app (PEN-204): the manifest and the Moss Pen. They hold
 * nothing of the owner's, and a browser may ask for them without the session's cookie, so they
 * are served signed out too.
 */
export const isInstallFile = (pathname: string): boolean =>
  pathname === '/app/manifest.webmanifest' ||
  pathname === '/app/apple-touch-icon.png' ||
  /^\/app\/icons\/[a-z0-9-]+\.png$/.test(pathname);

/** Whether `next`, from a sign-in, is a place in the app to come back to. */
export const isAppPath = (next: unknown): next is string =>
  typeof next === 'string' && /^\/app\/[A-Za-z0-9/_.-]*$/.test(next) && !next.includes('..');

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
export function sessionAnswer(
  session: Session,
  origin: string,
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
