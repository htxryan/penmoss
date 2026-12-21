/**
 * Relay backend for the Penmoss browser extension (PEN-255, A1901).
 *
 * Signs in through `identity.launchWebAuthFlow` to `/app/extension/authorize`, stores the
 * extension's 30-day rolling bearer token in `storage.local`, and proxies notebook listing,
 * git transport ops, writer secrets/records, clip pictures, and usage analytics to the owner's
 * relay with `Authorization: Bearer <token>`.
 */
import { analyticsOs, browserLabel, type BrowserAnalyticsOs } from '@penmoss/core/browser-label';
import type { ClipPageAnswer, ClipPictureAnswer } from '@penmoss/core/clip';
import type { GitAnswer, GitNotebookInfo } from '@penmoss/host-api';
import { createRelayAppClient } from '@penmoss/host-api/relay-client';
import { bestEffort } from '@penmoss/core/best-effort';

const RELAY_AUTH_STORAGE_KEY = 'penmoss.relayAuth';
const BROWSER_ID_STORAGE_KEY = 'penmoss.extensionBrowserId';

export interface StoredRelayAuth {
  readonly relayUrl: string;
  readonly token: string;
  readonly login: string;
  readonly tokenId?: string | undefined;
  readonly browserId: string;
}

export interface ExtensionStorageArea {
  get(keys: string | readonly string[]): Promise<Record<string, unknown>>;
  set(items: Record<string, unknown>): Promise<void>;
  remove(keys: string | readonly string[]): Promise<void>;
}

export interface ExtensionIdentityApi {
  getRedirectURL(path?: string): string;
  launchWebAuthFlow(details: {
    readonly url: string;
    readonly interactive?: boolean;
  }): Promise<string | undefined>;
}

/** Normalises and validates a user-entered relay URL (https required except localhost/127.0.0.1). */
export function normalizeRelayUrl(
  raw: string,
): { readonly ok: true; readonly url: string } | { readonly ok: false; readonly error: string } {
  const trimmed = raw.trim().replace(/\/+$/, '');
  if (!trimmed) return { ok: false, error: 'Enter your relay’s address, such as mcp.penmoss.app.' };
  const withScheme = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
  let parsed: URL;
  try {
    parsed = new URL(withScheme);
  } catch {
    return { ok: false, error: 'Enter a valid relay address, such as https://mcp.penmoss.app.' };
  }
  const local = parsed.hostname === '127.0.0.1' || parsed.hostname === 'localhost';
  if (parsed.protocol !== 'https:' && !(parsed.protocol === 'http:' && local)) {
    return { ok: false, error: 'Your relay address must use https://.' };
  }
  return { ok: true, url: parsed.origin };
}

/** Browser + OS label used for History commits and Settings → This Browser. */
export function detectExtensionLabel(userAgent = navigator.userAgent): string {
  return browserLabel(userAgent);
}

/** OS identifier matching `@penmoss/analytics` `AnalyticsOs`. */
export function detectAnalyticsOs(userAgent = navigator.userAgent): BrowserAnalyticsOs {
  return analyticsOs(userAgent);
}

function randomHex(byteCount: number): string {
  const bytes = crypto.getRandomValues(new Uint8Array(byteCount));
  return [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');
}

async function ensureBrowserId(storage: ExtensionStorageArea): Promise<string> {
  const stored = await storage.get(BROWSER_ID_STORAGE_KEY);
  const existing = stored[BROWSER_ID_STORAGE_KEY];
  if (typeof existing === 'string' && /^[0-9a-f]{32}$/.test(existing)) return existing;
  const created = randomHex(16);
  await storage.set({ [BROWSER_ID_STORAGE_KEY]: created });
  return created;
}

export async function readRelayAuth(
  storage: ExtensionStorageArea,
): Promise<StoredRelayAuth | null> {
  const stored = await storage.get(RELAY_AUTH_STORAGE_KEY);
  const raw = stored[RELAY_AUTH_STORAGE_KEY];
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  if (
    typeof obj['relayUrl'] !== 'string' ||
    typeof obj['token'] !== 'string' ||
    typeof obj['login'] !== 'string' ||
    typeof obj['browserId'] !== 'string'
  ) {
    return null;
  }
  return {
    relayUrl: obj['relayUrl'],
    token: obj['token'],
    login: obj['login'],
    tokenId: typeof obj['tokenId'] === 'string' ? obj['tokenId'] : undefined,
    browserId: obj['browserId'],
  };
}

export async function saveRelayAuth(
  storage: ExtensionStorageArea,
  auth: StoredRelayAuth,
): Promise<void> {
  await storage.set({ [RELAY_AUTH_STORAGE_KEY]: auth });
}

export async function clearRelayAuth(storage: ExtensionStorageArea): Promise<void> {
  await storage.remove(RELAY_AUTH_STORAGE_KEY);
}

/** Parses `#token=…&state=…&login=…&id=…` from the redirect URL returned by `launchWebAuthFlow`. */
export function parseAuthorizeCallback(
  callbackUrl: string,
  expectedState: string,
):
  | {
      readonly ok: true;
      readonly token: string;
      readonly login: string;
      readonly tokenId?: string | undefined;
    }
  | { readonly ok: false; readonly error: string } {
  let parsed: URL;
  try {
    parsed = new URL(callbackUrl);
  } catch {
    return { ok: false, error: 'Sign-in returned an unexpected address.' };
  }
  const hash = new URLSearchParams(
    parsed.hash.startsWith('#') ? parsed.hash.slice(1) : parsed.hash,
  );
  const state = hash.get('state');
  const token = hash.get('token');
  const login = hash.get('login');
  const tokenId = hash.get('id') ?? undefined;
  if (!state || state !== expectedState) {
    return { ok: false, error: 'Sign-in could not be verified. Please try again.' };
  }
  if (!token || !/^[0-9a-f]{48}$/.test(token) || !login) {
    return { ok: false, error: 'The relay did not return a valid session.' };
  }
  return { ok: true, token, login, tokenId };
}

/** Builds `/app/extension/authorize` URL for `identity.launchWebAuthFlow`. */
export function buildAuthorizeUrl(params: {
  readonly relayUrl: string;
  readonly extensionId: string;
  readonly origin: string;
  readonly redirectUri: string;
  readonly state: string;
  readonly label: string;
  readonly browserId: string;
}): string {
  const url = new URL('/app/extension/authorize', params.relayUrl);
  url.searchParams.set('extension_id', params.extensionId);
  url.searchParams.set('origin', params.origin);
  url.searchParams.set('redirect_uri', params.redirectUri);
  url.searchParams.set('state', params.state);
  url.searchParams.set('label', params.label);
  url.searchParams.set('browser', params.browserId);
  return url.toString();
}

/** Launches the browser's interactive OAuth flow against the user's relay and stores the bearer token. */
export async function signInToRelay(opts: {
  readonly rawUrl: string;
  readonly extensionId: string;
  readonly origin: string;
  readonly identity: ExtensionIdentityApi;
  readonly storage: ExtensionStorageArea;
  readonly label?: string;
}): Promise<
  | { readonly ok: true; readonly auth: StoredRelayAuth }
  | { readonly ok: false; readonly error: string }
> {
  const normalized = normalizeRelayUrl(opts.rawUrl);
  if (!normalized.ok) return normalized;
  const browserId = await ensureBrowserId(opts.storage);
  const state = randomHex(16);
  const redirectUri = opts.identity.getRedirectURL('callback');
  const authUrl = buildAuthorizeUrl({
    relayUrl: normalized.url,
    extensionId: opts.extensionId,
    origin: opts.origin,
    redirectUri,
    state,
    label: opts.label ?? detectExtensionLabel(),
    browserId,
  });
  let returnedUrl: string | undefined;
  try {
    returnedUrl = await opts.identity.launchWebAuthFlow({ url: authUrl, interactive: true });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return {
      ok: false,
      error: /cancel|closed/i.test(message) ? 'Sign-in was cancelled.' : message,
    };
  }
  if (!returnedUrl) return { ok: false, error: 'Sign-in was cancelled.' };
  const parsed = parseAuthorizeCallback(returnedUrl, state);
  if (!parsed.ok) return parsed;
  const auth: StoredRelayAuth = {
    relayUrl: normalized.url,
    token: parsed.token,
    login: parsed.login,
    tokenId: parsed.tokenId,
    browserId,
  };
  await saveRelayAuth(opts.storage, auth);
  return { ok: true, auth };
}

function relayClient(auth: StoredRelayAuth, http: typeof fetch = fetch) {
  return createRelayAppClient({
    auth: { kind: 'bearer', token: auth.token, baseUrl: auth.relayUrl },
    fetch: http,
  });
}

/** Signs out of the relay: revokes the bearer token server-side and forgets it locally. */
export async function signOutOfRelay(
  storage: ExtensionStorageArea,
  http: typeof fetch = fetch,
): Promise<void> {
  const auth = await readRelayAuth(storage);
  await clearRelayAuth(storage);
  if (!auth) return;
  await bestEffort(relayClient(auth, http).signOut(auth.browserId));
}

/** Lists notebooks from the owner's relay via `GET /app/notebooks`. */
export function listRelayNotebooks(
  auth: StoredRelayAuth,
  http: typeof fetch = fetch,
): Promise<{
  readonly notebooks: readonly GitNotebookInfo[];
  readonly signedOut: boolean;
}> {
  return relayClient(auth, http).listNotebooks();
}

/** Runs one wire-encoded git transport op against `POST /app/git/<localId>`. */
export function relayGitOp(
  auth: StoredRelayAuth,
  localId: string,
  wireBytes: Uint8Array,
  http: typeof fetch = fetch,
): Promise<{ readonly status: number; readonly bytes: Uint8Array } | null> {
  return relayClient(auth, http).gitWire(localId, wireBytes);
}

/** Proxies a writer call to `POST /app/writer`. */
export function relayWriterCall(
  auth: StoredRelayAuth,
  localId: string,
  call: Record<string, unknown>,
  http: typeof fetch = fetch,
): Promise<GitAnswer<unknown>> {
  return relayClient(auth, http).writerCall(localId, auth.browserId, call);
}

/** Proxies a clip page fetch to `POST /app/clip/page` (decoding `x-penmoss-clip-*` headers). */
export function relayClipPage(
  auth: StoredRelayAuth,
  url: string,
  http: typeof fetch = fetch,
): Promise<ClipPageAnswer> {
  return relayClient(auth, http).clipHost(false).page(url);
}

/** Proxies a clip picture fetch to `POST /app/clip/picture`. */
export function relayClipPicture(
  auth: StoredRelayAuth,
  url: string,
  http: typeof fetch = fetch,
): Promise<ClipPictureAnswer> {
  return relayClient(auth, http).clipHost(false).picture(url);
}

/** Proxies an analytics call to `POST /app/analytics`. */
export async function relayAnalyticsCall(
  auth: StoredRelayAuth,
  call: Record<string, unknown>,
  http: typeof fetch = fetch,
): Promise<unknown> {
  const answer = await relayClient(auth, http).analyticsCall(
    auth.browserId,
    detectAnalyticsOs(),
    call,
  );
  return answer.ok ? answer.value : null;
}
