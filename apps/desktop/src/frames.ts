/**
 * Plug-in frames on the Mac (PEN-296 T3, P3): `penmoss-frame://runner/frame` serves the runner
 * under the CSP its signed grant asks for, and only main holds the key, made new at each launch.
 * The page asks main to sign a grant (`frames.sign`) and gets the URL and the frame's token.
 */
import { randomBytes } from 'node:crypto';
import { frameKey, signRequest } from '@penmoss/plugin-runner/grant';
import { serveRunner } from '@penmoss/plugin-runner/serve';
import { APP_HOST, APP_SCHEME } from './config';

/** Where the app keeps its shipped plug-ins' files (protocol.ts serves them to frames). */
const SHIPPED_PLUGINS = `${APP_SCHEME}://${APP_HOST}/plugins/`;

/** The runner's scheme: privileged as standard and secure, so its frames get a real origin. */
export const FRAME_SCHEME = 'penmoss-frame';
/** The runner's origin, which the app's CSP lets it frame. */
export const FRAME_ORIGIN = `${FRAME_SCHEME}://runner`;
/** The runner's address: the one path the scheme answers. */
const FRAME_URL = `${FRAME_ORIGIN}/frame`;

let key: Promise<CryptoKey> | null = null;
/** This launch's signing key: nothing outside main ever sees it. */
const launchKey = (): Promise<CryptoKey> => (key ??= frameKey(randomBytes(32)));

/** The scheme's answer: the runner, for its one path; nothing else. */
export async function serveFrame(request: Request): Promise<Response> {
  const url = new URL(request.url);
  if (url.host !== 'runner' || url.pathname !== '/frame') {
    return new Response(null, { status: 404 });
  }
  return serveRunner(request, await launchKey());
}

/** A grant the page asked for, signed, as the runner URL and its token; null if malformed. */
export async function signFrame(
  asked: unknown,
): Promise<{ readonly url: string; readonly token: string } | null> {
  // A shipped plug-in's files load only from the app's own `plugins/` (P11).
  const assets = (asked as { assets?: unknown } | null)?.assets;
  if (assets !== undefined && !(typeof assets === 'string' && assets.startsWith(SHIPPED_PLUGINS)))
    return null;
  const signed = await signRequest(await launchKey(), asked);
  return signed ? { url: `${FRAME_URL}?${signed.query}`, token: signed.token } : null;
}

/** What a frame inside an app page may show: the runner, or a blob: or blank document. */
export function isFrameUrl(url: string): boolean {
  if (url === 'about:blank' || url === 'about:srcdoc' || url.startsWith('blob:')) return true;
  try {
    const parsed = new URL(url);
    return `${parsed.protocol}//${parsed.host}` === FRAME_ORIGIN && parsed.pathname === '/frame';
  } catch {
    return false;
  }
}
