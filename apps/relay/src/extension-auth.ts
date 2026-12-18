/**
 * Browser extension bearer authentication on the relay (PEN-255, A1901):
 *
 * The Penmoss browser extension runs on a `chrome-extension://` or `moz-extension://` origin, so
 * it cannot use the relay's SameSite cookie session or `callIsOwn`. Instead, `/app/extension/authorize`
 * takes the owner through GitHub sign-in (just like `/authorize`) and issues a bearer token kept
 * in KV, bound to both the extension's allowlisted ID (`ALLOWED_EXTENSION_IDS`) and its exact
 * origin, expiring 30 days after last use.
 *
 * Every `/app/*` API call with `Authorization: Bearer <token>` checks the token's owner,
 * allowlisted extension ID, exact `Origin` header, and rolling 30-day window, and answers with
 * strict per-origin CORS (`Access-Control-Allow-Origin: <bound origin>`, never `*`, never
 * credentials). Cookie sessions remain untouched and still require `callIsOwn`.
 */
import {
  isChromeExtensionId,
  isFirefoxExtensionId,
  isFirefoxOrigin,
} from '@penmoss/core/extension';
import { sameLogin, type RelayBasics } from './config';
import { randomId } from './session';

/** Rolling lifetime of an extension bearer token: 30 days from last use (A1901). */
export const EXTENSION_TOKEN_TTL_S = 30 * 24 * 60 * 60;
const EXTENSION_TOKEN_TTL_MS = EXTENSION_TOKEN_TTL_S * 1000;
/** Avoid rewriting KV on every request in a burst; refresh `lastUsedAt` once a minute. */
const RENEW_AFTER_MS = 60_000;

const TOKEN = /^[0-9a-f]{48}$/;
const INDEX_KEY = 'ext_index';
const tokenKey = (hash: string) => `ext_token:${hash}`;

export interface ExtensionTokenRecord {
  readonly id: string;
  readonly extensionId: string;
  readonly origin: string;
  readonly login: string;
  readonly label: string;
  readonly browser: string | null;
  readonly createdAt: number;
  readonly lastUsedAt: number;
}

interface ExtensionIndexEntry extends ExtensionTokenRecord {
  readonly tokenHash: string;
}

/** Public summary returned to Settings → This Browser (never exposes token or hash). */
export interface ExtensionTokenSummary {
  readonly id: string;
  readonly extensionId: string;
  readonly label: string;
  readonly createdAt: number;
  readonly lastUsedAt: number;
}

export type ExtensionAuthResult =
  | { readonly kind: 'none' }
  | {
      readonly kind: 'extension';
      readonly tokenHash: string;
      readonly record: ExtensionTokenRecord;
      readonly corsHeaders: Record<string, string>;
    }
  | {
      readonly kind: 'invalid';
      readonly status: 401 | 403;
      readonly code: string;
      readonly message: string;
      readonly corsHeaders: Record<string, string>;
    };

async function hexDigest(algorithm: 'SHA-256' | 'SHA-1', text: string): Promise<string> {
  const bytes = await crypto.subtle.digest(algorithm, new TextEncoder().encode(text));
  return [...new Uint8Array(bytes)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** Strict single-origin CORS headers for an authenticated extension request. */
const extensionCorsHeaders = (origin: string): Record<string, string> => ({
  'access-control-allow-origin': origin,
  vary: 'Origin',
});

/** Whether `extensionId` is on the relay's `ALLOWED_EXTENSION_IDS` list. */
export function extensionIdAllowed(extensionId: string, allowed: readonly string[]): boolean {
  const normalized = extensionId.trim().toLowerCase();
  if (!normalized) return false;
  return allowed.some((entry) => entry.toLowerCase() === normalized);
}

/**
 * Resolves and validates the canonical extension origin for an authorize request.
 * Chrome/Chromium always uses `chrome-extension://<id>`; Firefox passes its per-install
 * `moz-extension://<uuid>` origin.
 */
export function canonicalExtensionOrigin(
  extensionId: string,
  givenOrigin: string | null,
): string | null {
  const id = extensionId.trim().toLowerCase();
  if (isChromeExtensionId(id)) {
    const expected = `chrome-extension://${id}`;
    if (givenOrigin && givenOrigin !== expected) return null;
    return expected;
  }
  if (isFirefoxExtensionId(id)) {
    if (!givenOrigin || !isFirefoxOrigin(givenOrigin)) return null;
    return givenOrigin;
  }
  return null;
}

/**
 * Checks that `redirectUri` belongs to `extensionId`'s WebExtension `identity.launchWebAuthFlow`
 * redirect domain (`https://<id>.chromiumapp.org/…` for Chromium, or
 * `https://<sha1(id)>.extensions.allizom.org/…` for Firefox).
 */
export async function extensionRedirectAllowed(
  extensionId: string,
  redirectUri: string,
): Promise<boolean> {
  let url: URL;
  try {
    url = new URL(redirectUri);
  } catch {
    return false;
  }
  if (url.protocol !== 'https:') return false;
  const host = url.hostname.toLowerCase();
  const id = extensionId.trim().toLowerCase();
  if (isChromeExtensionId(id)) {
    return host === `${id}.chromiumapp.org`;
  }
  if (isFirefoxExtensionId(id)) {
    const hash = await hexDigest('SHA-1', id);
    return host === `${hash}.extensions.allizom.org`;
  }
  return false;
}

/** Whether a CORS preflight `Origin` belongs to an allowed extension family. */
function isAllowedExtensionOrigin(
  origin: string | null,
  allowed: readonly string[],
): origin is string {
  if (!origin) return false;
  if (origin.startsWith('chrome-extension://')) {
    const id = origin.slice('chrome-extension://'.length);
    return isChromeExtensionId(id) && extensionIdAllowed(id, allowed);
  }
  if (isFirefoxOrigin(origin)) {
    return allowed.some((id) => isFirefoxExtensionId(id));
  }
  return false;
}

/** Handles `OPTIONS` CORS preflight on `/app/*` API paths for allowed extension origins. */
export function preflightExtensionCors(request: Request, basics: RelayBasics): Response {
  const origin = request.headers.get('origin');
  if (!isAllowedExtensionOrigin(origin, basics.allowedExtensionIds)) {
    return new Response(null, { status: 403, headers: { vary: 'Origin' } });
  }
  return new Response(null, {
    status: 204,
    headers: {
      'access-control-allow-origin': origin,
      'access-control-allow-methods': 'GET, POST, OPTIONS',
      'access-control-allow-headers': 'authorization, content-type',
      'access-control-max-age': '600',
      vary: 'Origin',
    },
  });
}

async function readIndex(kv: KVNamespace, now: number): Promise<ExtensionIndexEntry[]> {
  const raw = await kv.get(INDEX_KEY);
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw) as ExtensionIndexEntry[];
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((entry) => now - entry.lastUsedAt <= EXTENSION_TOKEN_TTL_MS);
  } catch {
    return [];
  }
}

async function writeIndex(kv: KVNamespace, entries: readonly ExtensionIndexEntry[]): Promise<void> {
  if (entries.length === 0) {
    await kv.delete(INDEX_KEY);
    return;
  }
  await kv.put(INDEX_KEY, JSON.stringify(entries));
}

export interface IssueExtensionTokenInput {
  readonly extensionId: string;
  readonly origin: string;
  readonly login: string;
  readonly label: string;
  readonly browser: string | null;
}

/** Issues a new bearer token bound to the extension ID and origin, kept in KV for 30 days. */
export async function issueExtensionToken(
  kv: KVNamespace,
  input: IssueExtensionTokenInput,
  now = Date.now(),
): Promise<{ readonly token: string; readonly record: ExtensionTokenRecord }> {
  const token = randomId();
  const tokenHash = await hexDigest('SHA-256', token);
  const record: ExtensionTokenRecord = {
    id: randomId().slice(0, 16),
    extensionId: input.extensionId.trim().toLowerCase(),
    origin: input.origin,
    login: input.login,
    label: sanitizeExtensionLabel(input.label),
    browser: input.browser,
    createdAt: now,
    lastUsedAt: now,
  };
  await kv.put(tokenKey(tokenHash), JSON.stringify(record), {
    expirationTtl: EXTENSION_TOKEN_TTL_S,
  });
  const index = await readIndex(kv, now);
  await writeIndex(kv, [...index, { ...record, tokenHash }]);
  return { token, record };
}

/** Sanitizes the browser label shown on Settings → This Browser. */
export function sanitizeExtensionLabel(raw: string | null | undefined): string {
  const trimmed = (raw ?? '').replace(/[\r\n\t]+/g, ' ').trim();
  if (!trimmed) return 'Browser Extension';
  return trimmed.slice(0, 80);
}

/**
 * Authenticates an `Authorization: Bearer <token>` request from a browser extension.
 * Returns `{ kind: 'none' }` when no `Authorization` header is present so cookie auth can run.
 */
export async function readExtensionAuth(
  kv: KVNamespace,
  request: Request,
  basics: RelayBasics,
  now = Date.now(),
): Promise<ExtensionAuthResult> {
  const auth = request.headers.get('authorization');
  if (auth === null) return { kind: 'none' };
  const origin = request.headers.get('origin');
  const corsIfAllowed = isAllowedExtensionOrigin(origin, basics.allowedExtensionIds)
    ? extensionCorsHeaders(origin)
    : {};
  const match = /^Bearer\s+([0-9a-f]{48})$/i.exec(auth.trim());
  if (!match || !TOKEN.test(match[1]!.toLowerCase())) {
    return {
      kind: 'invalid',
      status: 401,
      code: 'signed_out',
      message: 'Sign in to this relay again from the browser extension.',
      corsHeaders: corsIfAllowed,
    };
  }
  const tokenHash = await hexDigest('SHA-256', match[1]!.toLowerCase());
  const stored = await kv.get(tokenKey(tokenHash));
  if (!stored) {
    return {
      kind: 'invalid',
      status: 401,
      code: 'signed_out',
      message: 'Sign in to this relay again from the browser extension.',
      corsHeaders: corsIfAllowed,
    };
  }
  const record = JSON.parse(stored) as ExtensionTokenRecord;
  if (now - record.lastUsedAt > EXTENSION_TOKEN_TTL_MS) {
    await kv.delete(tokenKey(tokenHash));
    return {
      kind: 'invalid',
      status: 401,
      code: 'signed_out',
      message: 'This extension session expired. Sign in again.',
      corsHeaders: corsIfAllowed,
    };
  }
  if (!sameLogin(record.login, basics.owner)) {
    return {
      kind: 'invalid',
      status: 403,
      code: 'forbidden',
      message: 'This token does not belong to this relay’s owner.',
      corsHeaders: {},
    };
  }
  if (!extensionIdAllowed(record.extensionId, basics.allowedExtensionIds)) {
    return {
      kind: 'invalid',
      status: 403,
      code: 'extension_not_allowed',
      message: 'This browser extension is not allowed on this relay.',
      corsHeaders: {},
    };
  }
  if (!origin || origin !== record.origin) {
    return {
      kind: 'invalid',
      status: 403,
      code: 'not_own',
      message: 'This call isn’t from the signed-in browser extension.',
      corsHeaders: {},
    };
  }
  let current = record;
  if (now - record.lastUsedAt >= RENEW_AFTER_MS) {
    current = { ...record, lastUsedAt: now };
    await kv.put(tokenKey(tokenHash), JSON.stringify(current), {
      expirationTtl: EXTENSION_TOKEN_TTL_S,
    });
    const index = await readIndex(kv, now);
    const updated = index.map((entry) =>
      entry.tokenHash === tokenHash ? { ...entry, lastUsedAt: now } : entry,
    );
    await writeIndex(kv, updated);
  }
  return {
    kind: 'extension',
    tokenHash,
    record: current,
    corsHeaders: extensionCorsHeaders(current.origin),
  };
}

/** Lists active signed-in browser extensions for Settings → This Browser. */
export async function listExtensionTokens(
  kv: KVNamespace,
  now = Date.now(),
): Promise<readonly ExtensionTokenSummary[]> {
  const index = await readIndex(kv, now);
  const alive: ExtensionIndexEntry[] = [];
  for (const entry of index) {
    const raw = await kv.get(tokenKey(entry.tokenHash));
    if (!raw) continue;
    const record = JSON.parse(raw) as ExtensionTokenRecord;
    if (now - record.lastUsedAt <= EXTENSION_TOKEN_TTL_MS) {
      alive.push({ ...record, tokenHash: entry.tokenHash });
    }
  }
  if (alive.length !== index.length) {
    await writeIndex(kv, alive);
  }
  return alive
    .sort((a, b) => b.lastUsedAt - a.lastUsedAt)
    .map(({ id, extensionId, label, createdAt, lastUsedAt }) => ({
      id,
      extensionId,
      label,
      createdAt,
      lastUsedAt,
    }));
}

/** Revokes one signed-in extension by its public summary ID (from Settings → This Browser). */
export async function revokeExtensionTokenById(
  kv: KVNamespace,
  id: string,
  now = Date.now(),
): Promise<ExtensionTokenRecord | null> {
  const index = await readIndex(kv, now);
  const found = index.find((entry) => entry.id === id);
  if (!found) return null;
  await kv.delete(tokenKey(found.tokenHash));
  await writeIndex(
    kv,
    index.filter((entry) => entry.id !== id),
  );
  return found;
}

/** Revokes one signed-in extension by its token hash (from the extension's own Sign Out). */
export async function revokeExtensionTokenByHash(
  kv: KVNamespace,
  tokenHash: string,
  now = Date.now(),
): Promise<ExtensionTokenRecord | null> {
  const raw = await kv.get(tokenKey(tokenHash));
  await kv.delete(tokenKey(tokenHash));
  const index = await readIndex(kv, now);
  const next = index.filter((entry) => entry.tokenHash !== tokenHash);
  if (next.length !== index.length) {
    await writeIndex(kv, next);
  }
  return raw ? (JSON.parse(raw) as ExtensionTokenRecord) : null;
}
