/**
 * Relay backend for the Penmoss browser extension (PEN-255, A1901).
 *
 * Signs in through `identity.launchWebAuthFlow` to `/app/extension/authorize`, stores the
 * extension's 30-day rolling bearer token in `storage.local`, and proxies notebook listing,
 * git transport ops, writer secrets/records, clip pictures, and usage analytics to the owner's
 * relay with `Authorization: Bearer <token>`.
 */
import { placeKey } from '@penmoss/git-notebook';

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

interface RelayBridgeNotebook {
  readonly notebookId: string;
  readonly name: string;
  readonly remote: string;
  readonly repository: string;
  readonly branch: string;
  readonly dir: string;
  readonly hasToken: boolean;
}

export interface ExtensionGitNotebookInfo {
  readonly localId: string;
  readonly notebookId: string;
  readonly name: string;
  readonly create: boolean;
  readonly remote: string;
  readonly repository: string;
  readonly host: string;
  readonly branch: string;
  readonly dir: string;
  readonly pushDelayS: number;
  readonly pullEveryMin: number;
  readonly sign: boolean;
  readonly author: null;
  readonly hasToken: boolean;
  readonly filterIgnored: boolean;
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
  const browser = /Edg\//.test(userAgent)
    ? 'Edge'
    : /Brave/.test(userAgent)
      ? 'Brave'
      : /Vivaldi\//.test(userAgent)
        ? 'Vivaldi'
        : /OPR\//.test(userAgent)
          ? 'Opera'
          : /Firefox\//.test(userAgent)
            ? 'Firefox'
            : /Chrome\//.test(userAgent)
              ? 'Chrome'
              : 'Browser';
  const os = /Mac OS X|Macintosh/.test(userAgent)
    ? 'macOS'
    : /Windows/.test(userAgent)
      ? 'Windows'
      : /Linux/.test(userAgent)
        ? 'Linux'
        : null;
  return os ? `${browser} on ${os}` : browser;
}

/** OS identifier matching `@penmoss/core/analytics` `AnalyticsOs`. */
export function detectAnalyticsOs(
  userAgent = navigator.userAgent,
): 'mac' | 'windows' | 'linux' | 'unknown' {
  if (/Mac OS X|Macintosh/.test(userAgent)) return 'mac';
  if (/Windows/.test(userAgent)) return 'windows';
  if (/Linux/.test(userAgent)) return 'linux';
  return 'unknown';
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

/** Signs out of the relay: revokes the bearer token server-side and forgets it locally. */
export async function signOutOfRelay(
  storage: ExtensionStorageArea,
  http: typeof fetch = fetch,
): Promise<void> {
  const auth = await readRelayAuth(storage);
  await clearRelayAuth(storage);
  if (!auth) return;
  await http(`${auth.relayUrl}/app/sign-out`, {
    method: 'POST',
    headers: {
      authorization: `Bearer ${auth.token}`,
      'content-type': 'application/json',
    },
    body: JSON.stringify({ browser: auth.browserId }),
  }).catch(() => undefined);
}

/** Lists notebooks from the owner's relay via `GET /app/notebooks`. */
export async function listRelayNotebooks(
  auth: StoredRelayAuth,
  http: typeof fetch = fetch,
): Promise<{
  readonly notebooks: readonly ExtensionGitNotebookInfo[];
  readonly signedOut: boolean;
}> {
  try {
    const response = await http(`${auth.relayUrl}/app/notebooks`, {
      method: 'GET',
      headers: { authorization: `Bearer ${auth.token}` },
    });
    if (response.status === 401) return { notebooks: [], signedOut: true };
    if (!response.ok) return { notebooks: [], signedOut: false };
    const body = (await response.json().catch(() => null)) as {
      readonly ok?: boolean;
      readonly value?: readonly RelayBridgeNotebook[];
    } | null;
    if (!body?.ok || !Array.isArray(body.value)) return { notebooks: [], signedOut: false };
    const list: readonly RelayBridgeNotebook[] = body.value;
    const notebooks: ExtensionGitNotebookInfo[] = list.map((each) => {
      const localId = placeKey({
        repository: each.repository.replace(/^github\.com\//, ''),
        branch: each.branch,
        root: each.dir ? `${each.dir}/` : '',
      });
      return {
        localId,
        notebookId: each.notebookId,
        name: each.name,
        create: false,
        remote: each.remote,
        repository: each.repository,
        host: 'github.com',
        branch: each.branch,
        dir: each.dir,
        pushDelayS: 5,
        pullEveryMin: 1,
        sign: false,
        author: null,
        hasToken: each.hasToken,
        filterIgnored: false,
      };
    });
    return { notebooks, signedOut: false };
  } catch {
    return { notebooks: [], signedOut: false };
  }
}

/** Runs one wire-encoded git transport op against `POST /app/git/<localId>`. */
export async function relayGitOp(
  auth: StoredRelayAuth,
  localId: string,
  wireBytes: Uint8Array,
  http: typeof fetch = fetch,
): Promise<{ readonly status: number; readonly bytes: Uint8Array } | null> {
  try {
    const response = await http(`${auth.relayUrl}/app/git/${encodeURIComponent(localId)}`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${auth.token}`,
        'content-type': 'application/octet-stream',
      },
      body: new Uint8Array(wireBytes),
    });
    return { status: response.status, bytes: new Uint8Array(await response.arrayBuffer()) };
  } catch {
    return null;
  }
}

/** Proxies a writer call to `POST /app/writer`. */
export async function relayWriterCall(
  auth: StoredRelayAuth,
  localId: string,
  call: Record<string, unknown>,
  http: typeof fetch = fetch,
): Promise<{
  readonly ok: boolean;
  readonly value?: unknown;
  readonly error?: { readonly code: string; readonly message: string };
}> {
  try {
    const response = await http(`${auth.relayUrl}/app/writer`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${auth.token}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify({ notebook: localId, browser: auth.browserId, call }),
    });
    return (await response.json()) as {
      ok: boolean;
      value?: unknown;
      error?: { code: string; message: string };
    };
  } catch {
    return {
      ok: false,
      error: { code: 'network', message: 'The relay can’t be reached. Check your connection.' },
    };
  }
}

/** Proxies a clip picture fetch to `POST /app/clip/picture`. */
export async function relayClipPicture(
  auth: StoredRelayAuth,
  url: string,
  http: typeof fetch = fetch,
): Promise<
  | { readonly ok: true; readonly bytes: Uint8Array }
  | { readonly ok: false; readonly reason: string; readonly status?: number }
> {
  try {
    const response = await http(`${auth.relayUrl}/app/clip/picture`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${auth.token}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify({ url }),
    });
    const contentType = response.headers.get('content-type') ?? '';
    if (response.ok && contentType.startsWith('application/octet-stream')) {
      return { ok: true, bytes: new Uint8Array(await response.arrayBuffer()) };
    }
    const body = (await response.json().catch(() => null)) as {
      reason?: string;
      status?: number;
    } | null;
    return {
      ok: false,
      reason: typeof body?.reason === 'string' ? body.reason : 'network',
      ...(typeof body?.status === 'number' ? { status: body.status } : {}),
    };
  } catch {
    return { ok: false, reason: 'network' };
  }
}

/** Proxies an analytics call to `POST /app/analytics`. */
export async function relayAnalyticsCall(
  auth: StoredRelayAuth,
  call: Record<string, unknown>,
  http: typeof fetch = fetch,
): Promise<unknown> {
  try {
    const response = await http(`${auth.relayUrl}/app/analytics`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${auth.token}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        browser: auth.browserId,
        os: detectAnalyticsOs(),
        call,
      }),
    });
    if (!response.ok) return null;
    const body = (await response.json().catch(() => null)) as {
      ok?: boolean;
      value?: unknown;
    } | null;
    return body?.ok ? (body.value ?? null) : null;
  } catch {
    return null;
  }
}
