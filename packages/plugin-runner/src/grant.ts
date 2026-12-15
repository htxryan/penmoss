/**
 * A frame's grant (PEN-296 T3, P3–P5): what one runner frame may reach, signed by the platform
 * that serves the runner (the Mac's main process, the relay, Android) with a key only it holds.
 * The runner's CSP header is built from the grant, so a frame that navigates itself to another
 * grant's URL needs that grant's signature, which only the host was given.
 *
 * Each grant also names a token, HMAC(key, nonce): the server writes it into the runner's page,
 * and the host gets it from the signer. A page frame says hello to the host with it, so a
 * viewer that made the page's frame can't stand in for the page (P5): it sees the URL (the
 * nonce), never the token.
 */
import { validNetworkHost } from './hosts';

/** What a frame is: a plugin's own UI, or a page's content (each with its own grants). */
export type FrameKind = 'plugin' | 'page';

export interface FrameGrant {
  readonly v: 1;
  readonly kind: FrameKind;
  /** Hosts it may load from and send to (`api.example.com`, `*.example.com`). */
  readonly network: readonly string[];
  /** It may show a page frame of its own (the contentFrames permission). */
  readonly frames: boolean;
  /**
   * A shipped plugin's files on the app's own origin (P11), a folder URL ending in `/`: the
   * frame loads its files from there and may reach nothing else of the app's.
   */
  readonly assets?: string;
  /** Until when the URL is good (ms since 1970). */
  readonly exp: number;
  /** Makes each grant's URL and token its own. */
  readonly nonce: string;
}

/** How long a signed grant's URL is good: a frame reloads within a session. */
export const GRANT_TTL_MS = 24 * 60 * 60 * 1000;

// Hosts a frame may reach are checked in ./hosts, which has no Web Crypto (PEN-296 T5).
export { validNetworkHost };

/**
 * A shipped plugin's folder on the app's own origin (P11): absolute, the app's `plugins/<folder>/`,
 * no query. Each platform's signer also checks it is its own app's origin.
 */
const ASSETS =
  /^(?:https?|app):\/\/[a-z0-9.-]+(?::\d{1,5})?\/(?:[A-Za-z0-9._~-]+\/)*plugins\/[a-z0-9-]+\/$/;

/** A page's offline Artifact Runtime folder (PEN-342 T3): strictly `plugins/pages/runtime/`. */
const PAGE_RUNTIME_ASSETS =
  /^(?:https?|app):\/\/[a-z0-9.-]+(?::\d{1,5})?\/(?:[A-Za-z0-9._~-]+\/)*plugins\/pages\/runtime\/$/;

function validAssets(url: unknown, kind: FrameKind = 'plugin'): url is string {
  if (typeof url !== 'string' || url.length > 300 || url.includes('/../')) return false;
  return kind === 'page' ? PAGE_RUNTIME_ASSETS.test(url) : ASSETS.test(url);
}

const encoder = new TextEncoder();

function base64url(bytes: Uint8Array): string {
  let text = '';
  for (const byte of bytes) text += String.fromCharCode(byte);
  return btoa(text).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromBase64url(text: string): Uint8Array | null {
  try {
    const plain = atob(text.replace(/-/g, '+').replace(/_/g, '/'));
    return Uint8Array.from(plain, (char) => char.charCodeAt(0));
  } catch {
    return null;
  }
}

/** The signing key, from 32 or more random bytes the platform keeps. */
export function frameKey(raw: Uint8Array): Promise<CryptoKey> {
  if (raw.length < 32) throw new RangeError('A frame key needs at least 32 bytes.');
  return crypto.subtle.importKey(
    'raw',
    raw as BufferSource,
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign', 'verify'],
  );
}

async function mac(key: CryptoKey, text: string): Promise<string> {
  return base64url(new Uint8Array(await crypto.subtle.sign('HMAC', key, encoder.encode(text))));
}

/** A new grant's nonce. */
export function newNonce(): string {
  return base64url(crypto.getRandomValues(new Uint8Array(16)));
}

/** The runner's query for a grant (`g`, `s`) and the token its page will hold. */
export async function signGrant(
  key: CryptoKey,
  grant: FrameGrant,
): Promise<{ readonly query: string; readonly token: string }> {
  const payload = base64url(encoder.encode(JSON.stringify(grant)));
  const sig = await mac(key, `grant:${payload}`);
  return { query: `g=${payload}&s=${sig}`, token: await frameToken(key, grant.nonce) };
}

/** The token a grant's runner holds. */
export function frameToken(key: CryptoKey, nonce: string): Promise<string> {
  return mac(key, `token:${nonce}`);
}

/** The grant a runner URL carries, if its signature holds and it hasn't expired; else null. */
export async function verifyGrant(
  key: CryptoKey,
  params: URLSearchParams,
  now: number = Date.now(),
): Promise<FrameGrant | null> {
  const payload = params.get('g');
  const sig = fromBase64url(params.get('s') ?? '');
  if (!payload || !sig) return null;
  const good = await crypto.subtle.verify(
    'HMAC',
    key,
    sig as BufferSource,
    encoder.encode(`grant:${payload}`),
  );
  if (!good) return null;
  const bytes = fromBase64url(payload);
  if (!bytes) return null;
  let grant: unknown;
  try {
    grant = JSON.parse(new TextDecoder().decode(bytes));
  } catch {
    return null;
  }
  if (!isGrant(grant) || grant.exp < now) return null;
  return grant;
}

function isGrant(value: unknown): value is FrameGrant {
  if (!value || typeof value !== 'object') return false;
  const g = value as Record<string, unknown>;
  return (
    g['v'] === 1 &&
    (g['kind'] === 'plugin' || g['kind'] === 'page') &&
    Array.isArray(g['network']) &&
    g['network'].every((host) => typeof host === 'string' && validNetworkHost(host)) &&
    typeof g['frames'] === 'boolean' &&
    (g['assets'] === undefined || validAssets(g['assets'], g['kind'])) &&
    typeof g['exp'] === 'number' &&
    typeof g['nonce'] === 'string'
  );
}

/**
 * A grant the app asked a platform to sign (`frames.sign`), checked: its kind, its hosts and
 * whether it may show a page frame. The signer adds the time and the nonce. Null when the
 * request is malformed, so every platform refuses the same requests.
 */
export async function signRequest(
  key: CryptoKey,
  asked: unknown,
  now: number = Date.now(),
): Promise<{ readonly query: string; readonly token: string } | null> {
  const request = asked as {
    kind?: unknown;
    network?: unknown;
    frames?: unknown;
    assets?: unknown;
  } | null;
  if (!request || (request.kind !== 'plugin' && request.kind !== 'page')) return null;
  if (typeof request.frames !== 'boolean' || !Array.isArray(request.network)) return null;
  const network = request.network as unknown[];
  if (network.length > 50) return null;
  if (!network.every((host) => typeof host === 'string' && validNetworkHost(host))) return null;
  // A plugin's own UI loads from its shipped plugin folder; a page may load only the offline Artifact Runtime (PEN-342 T3).
  if (request.assets !== undefined && !validAssets(request.assets, request.kind)) return null;
  return signGrant(key, {
    v: 1,
    kind: request.kind,
    network: network as string[],
    frames: request.frames,
    ...(request.assets === undefined ? {} : { assets: request.assets }),
    exp: now + GRANT_TTL_MS,
    nonce: newNonce(),
  });
}
