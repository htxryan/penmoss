/**
 * Serving the runner (PEN-296 T3, P3): every platform answers its runner URL the same way, with
 * this function. Its CSP header is built from the signed grant; a URL whose grant doesn't verify
 * gets a page that runs nothing.
 */
import { frameToken, verifyGrant, type FrameGrant } from './grant';
import { RUNNER_HTML } from './runner.gen';

/** Where the runner page says which frame it is; the server fills it in. */
const FRAME_META = '<!--penmoss-frame-->';

/**
 * The CSP of a frame with `grant`. Scripts and styles may be inline or from the frame's own
 * blob: URLs; nothing loads from or reaches anywhere but the hosts it was granted. It runs
 * sandboxed even if opened on its own (`sandbox`), can't post a form or change its base URL
 * away from the runner, and shows a page frame only with the contentFrames permission: the
 * runner's own path, never anything else its origin serves (on the relay, the app; A1820).
 */
export function frameCsp(grant: FrameGrant, runnerOrigin: string, runnerPath = '/'): string {
  const hosts = grant.network.map((host) => `https://${host}`).join(' ');
  // A shipped plug-in's own folder on the app's origin, and nothing else of the app's (P11).
  const assets = grant.assets ?? '';
  const from = (...sources: string[]) => [...sources, assets, hosts].filter(Boolean).join(' ');
  return [
    "default-src 'none'",
    `script-src ${from("'unsafe-inline'", "'unsafe-eval'", 'blob:')}`,
    `style-src ${from("'unsafe-inline'", 'blob:')}`,
    `img-src ${from('blob:', 'data:')}`,
    `font-src ${from('blob:', 'data:')}`,
    `media-src ${from('blob:', 'data:')}`,
    `connect-src ${from('blob:', 'data:')}`,
    'worker-src blob:',
    `frame-src ${grant.frames ? `${runnerOrigin}${runnerPath}` : "'none'"}`,
    "form-action 'none'",
    `base-uri ${[runnerOrigin, assets].filter(Boolean).join(' ')}`,
    // Forms raise submit events for a page's own scripts; `form-action 'none'` still sends none.
    'sandbox allow-scripts allow-forms',
  ].join('; ');
}

const REFUSED = '<!doctype html><meta charset="utf-8"><title>Not Allowed</title>';

/** The answer to a request for the runner: its page with its frame's token, under its CSP. */
export async function serveRunner(
  request: Request,
  key: CryptoKey,
  now: number = Date.now(),
): Promise<Response> {
  const url = new URL(request.url);
  const headers = {
    'Content-Type': 'text/html; charset=utf-8',
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'no-referrer',
    'Cache-Control': 'no-store',
  };
  const grant = await verifyGrant(key, url.searchParams, now);
  if (!grant) {
    return new Response(REFUSED, {
      status: 403,
      headers: { ...headers, 'Content-Security-Policy': "default-src 'none'; sandbox" },
    });
  }
  const body = runnerPage(await frameToken(key, grant.nonce), grant.kind);
  return new Response(request.method === 'HEAD' ? null : body, {
    status: 200,
    // A custom scheme's origin is opaque to URL (`penmoss-frame:`): its scheme and host instead.
    headers: {
      ...headers,
      'Content-Security-Policy': frameCsp(grant, `${url.protocol}//${url.host}`, url.pathname),
    },
  });
}

/**
 * The runner's page for a frame that holds `token`: what a platform answers its runner URL with,
 * under `frameCsp`. Android's plug-in page, which makes its own tokens, hands it to the app.
 */
export function runnerPage(token: string, kind: FrameGrant['kind']): string {
  const meta = `<meta name="penmoss-frame" content="${escapeAttr(JSON.stringify({ token, kind }))}">`;
  return RUNNER_HTML.replace(FRAME_META, meta);
}

function escapeAttr(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
}
