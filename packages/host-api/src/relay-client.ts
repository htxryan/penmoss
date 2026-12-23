/**
 * One typed HTTP client for the relay's `/app/*` endpoints shared by the relay Browser App
 * (cookie + `x-penmoss-csrf` auth) and the browser extension (`Authorization: Bearer` auth)
 * (PEN-407 / T5).
 *
 * Keeps the browser/extension relay cadence (`RELAY_BROWSER_CADENCE` / `RELAY_SHARED_CADENCE`),
 * notebook key derivation (`relayNotebookKey`), `RelayNotebookInfo → GitNotebookInfo` mapping,
 * git wire transport, writer calls, usage analytics calls, web-clip page/picture/render calls,
 * frame grants, and sign-out / extension listing in one portable, DOM-free module.
 */
import { fromBase64 } from '@penmoss/core/base64';
import {
  isClipReason,
  type ClipHost,
  type ClipPageAnswer,
  type ClipPictureAnswer,
  type ClipRefusal,
  type ClipRenderAnswer,
} from '@penmoss/core/clip';
import { ARCHIVE_OP, ARCHIVE_TYPE, decodeWire, encodeWire, placeKey } from '@penmoss/git-notebook';
import type { DesktopFrameRequest } from './frames';
import type { GitAnswer, GitNotebookInfo, RelayNotebookInfo } from './git';
import type { AppSession, ExtensionTokenSummary } from './relay-bridge';

/** Default cadence for a kept browser tab or extension talking to a relay (A1712). */
export const RELAY_BROWSER_CADENCE = { pushDelayS: 5, pullEveryMin: 1 } as const;
/** A shared computer keeps nothing past the tab: it pushes at once (A1712). */
export const RELAY_SHARED_CADENCE = { pushDelayS: 1, pullEveryMin: 1 } as const;

interface RelayNotebookCadence {
  readonly pushDelayS: number;
  readonly pullEveryMin: number;
}

/** The notebook's key on the relay (`placeKey`): its git endpoint address there. */
export const relayNotebookKey = (
  each: Pick<RelayNotebookInfo, 'repository' | 'branch' | 'dir'>,
): string =>
  placeKey({
    repository: each.repository.replace(/^github\.com\//, ''),
    branch: each.branch,
    root: each.dir ? `${each.dir}/` : '',
  });

/** Converts a relay notebook summary into the `GitNotebookInfo` shape used by the host bridge. */
export function relayNotebookToGitInfo(
  each: RelayNotebookInfo,
  cadence: RelayNotebookCadence = RELAY_BROWSER_CADENCE,
): GitNotebookInfo {
  return {
    localId: relayNotebookKey(each),
    notebookId: each.notebookId,
    name: each.name,
    create: false,
    remote: each.remote,
    repository: each.repository,
    host: 'github.com',
    branch: each.branch,
    dir: each.dir,
    pushDelayS: cadence.pushDelayS,
    pullEveryMin: cadence.pullEveryMin,
    sign: false,
    author: null,
    hasToken: each.hasToken,
    filterIgnored: false,
  };
}

/** Authentication strategy for `/app/*` requests. */
type RelayAppAuth =
  | { readonly kind: 'cookie'; readonly csrf: string; readonly baseUrl?: string }
  | { readonly kind: 'bearer'; readonly token: string; readonly baseUrl: string };

/** `GET /app/session`'s answer; `offline` is any answer but a session or a sign-in to do. */
type RelaySessionAnswer =
  | { readonly status: 'signedIn'; readonly session: AppSession }
  | { readonly status: 'signedOut' }
  | { readonly status: 'offline' };

interface RelayAppClientOptions {
  readonly auth: RelayAppAuth;
  readonly fetch?: typeof fetch;
}

const OFFLINE_ANSWER: GitAnswer<never> = {
  ok: false,
  error: { code: 'network', message: 'The relay can’t be reached. Check your connection.' },
};

const CANCELLED_ANSWER: GitAnswer<never> = {
  ok: false,
  error: { code: 'cancelled', message: 'Stopped.' },
};

async function clipRefusalIn(response: Response | null): Promise<ClipRefusal> {
  const answer = (await response?.json().catch(() => null)) as {
    reason?: unknown;
    status?: unknown;
  } | null;
  if (!isClipReason(answer?.reason)) return { ok: false, reason: 'network' };
  return typeof answer.status === 'number'
    ? { ok: false, reason: answer.reason, status: answer.status }
    : { ok: false, reason: answer.reason };
}

function isOctetStream(response: Response | null): response is Response {
  if (!response?.ok) return false;
  const contentType = response.headers.get('content-type') ?? '';
  return contentType.startsWith('application/octet-stream');
}

function decodeClipHeader(response: Response, name: string): string {
  const raw = response.headers.get(name) ?? '';
  if (!raw) return '';
  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
}

interface RelayAppClient {
  /** Who is signed in (`GET /app/session`), which also renews the session. */
  session(): Promise<RelaySessionAnswer>;
  /** Is This Your Computer?'s answer: the session's lifetime follows it. */
  answerMode(mode: 'kept' | 'shared'): Promise<boolean>;
  listNotebooks(
    cadence?: (each: RelayNotebookInfo) => RelayNotebookCadence,
  ): Promise<{ readonly notebooks: readonly GitNotebookInfo[]; readonly signedOut: boolean }>;
  gitWire(
    localId: string,
    wireBytes: Uint8Array,
    signal?: AbortSignal,
  ): Promise<{ readonly status: number; readonly bytes: Uint8Array } | null>;
  gitOp(
    localId: string,
    name: string,
    args: readonly unknown[],
    signal?: AbortSignal,
  ): Promise<GitAnswer<unknown>>;
  /** A commit's tarball, as the relay passes it on from GitHub (A2016). */
  gitArchive(
    localId: string,
    commit: string,
    signal?: AbortSignal,
  ): Promise<GitAnswer<ReadableStream<Uint8Array>>>;
  writerCall<T = unknown>(
    localId: string,
    browser: string | null,
    call: Record<string, unknown>,
  ): Promise<GitAnswer<T>>;
  analyticsCall<T = unknown>(
    browser: string,
    os: string,
    call: Record<string, unknown>,
    keepalive?: boolean,
  ): Promise<{ readonly ok: true; readonly value: T } | { readonly ok: false }>;
  clipHost(screenshots: boolean): ClipHost;
  signFrameGrant(
    request: DesktopFrameRequest,
  ): Promise<{ readonly url: string; readonly token: string } | null>;
  signOut(browser?: string | null): Promise<boolean>;
  listExtensions(): Promise<readonly ExtensionTokenSummary[] | null>;
  revokeExtension(id: string): Promise<boolean>;
}

/** Creates a typed client for a relay's `/app/*` endpoints. */
export function createRelayAppClient(options: RelayAppClientOptions): RelayAppClient {
  const { auth } = options;
  const http =
    options.fetch ?? ((input: RequestInfo | URL, init?: RequestInit) => fetch(input, init));
  const base = (auth.baseUrl ?? '').replace(/\/+$/, '');

  const urlFor = (path: string) => `${base}${path}`;

  const authHeaders = (extra?: Record<string, string>): Record<string, string> =>
    auth.kind === 'cookie'
      ? { 'x-penmoss-csrf': auth.csrf, ...extra }
      : { authorization: `Bearer ${auth.token}`, ...extra };

  const requestInit = (
    method: string,
    headers: Record<string, string>,
    extra?: { body?: BodyInit; signal?: AbortSignal; keepalive?: boolean },
  ): RequestInit => ({
    method,
    ...(auth.kind === 'cookie' ? { credentials: 'same-origin' as const } : {}),
    headers,
    ...(extra?.body !== undefined ? { body: extra.body } : {}),
    ...(extra?.signal !== undefined ? { signal: extra.signal } : {}),
    ...(extra?.keepalive !== undefined ? { keepalive: extra.keepalive } : {}),
  });

  const clipPost = async (
    path: string,
    body: Record<string, unknown>,
  ): Promise<Response | null> => {
    try {
      return await http(
        urlFor(`/app/clip/${path}`),
        requestInit('POST', authHeaders({ 'content-type': 'application/json' }), {
          body: JSON.stringify(body),
        }),
      );
    } catch {
      return null;
    }
  };

  const gitPost = (localId: string, wireBytes: Uint8Array, signal?: AbortSignal) =>
    http(
      urlFor(`/app/git/${encodeURIComponent(localId)}`),
      requestInit('POST', authHeaders({ 'content-type': 'application/octet-stream' }), {
        body: new Uint8Array(wireBytes),
        ...(signal ? { signal } : {}),
      }),
    );

  const gitWire: RelayAppClient['gitWire'] = async (localId, wireBytes, signal) => {
    try {
      const response = await gitPost(localId, wireBytes, signal);
      return { status: response.status, bytes: new Uint8Array(await response.arrayBuffer()) };
    } catch {
      return null;
    }
  };

  // A read needs no call token: a cookie's goes with it, a bearer's is its own.
  const readHeaders = (): Record<string, string> => (auth.kind === 'bearer' ? authHeaders() : {});

  return {
    session: async () => {
      try {
        const response = await http(urlFor('/app/session'), requestInit('GET', readHeaders()));
        if (response.status === 401) return { status: 'signedOut' };
        if (!response.ok) return { status: 'offline' };
        return { status: 'signedIn', session: (await response.json()) as AppSession };
      } catch {
        return { status: 'offline' };
      }
    },

    answerMode: async (mode) => {
      try {
        const response = await http(
          urlFor('/app/session'),
          requestInit('POST', authHeaders({ 'content-type': 'application/json' }), {
            body: JSON.stringify({ mode }),
          }),
        );
        return response.ok;
      } catch {
        return false;
      }
    },

    listNotebooks: async (cadence) => {
      try {
        const response = await http(urlFor('/app/notebooks'), requestInit('GET', readHeaders()));
        if (response.status === 401) return { notebooks: [], signedOut: true };
        if (!response.ok) return { notebooks: [], signedOut: false };
        const body = (await response.json().catch(() => null)) as {
          readonly ok?: boolean;
          readonly value?: readonly RelayNotebookInfo[];
        } | null;
        if (!body?.ok || !Array.isArray(body.value)) return { notebooks: [], signedOut: false };
        const list: readonly RelayNotebookInfo[] = body.value;
        return {
          notebooks: list.map((each) =>
            relayNotebookToGitInfo(each, cadence ? cadence(each) : RELAY_BROWSER_CADENCE),
          ),
          signedOut: false,
        };
      } catch {
        return { notebooks: [], signedOut: false };
      }
    },

    gitWire,

    gitOp: async (localId, name, args, signal) => {
      const got = await gitWire(localId, encodeWire({ op: name, args }), signal);
      if (!got) return signal?.aborted ? CANCELLED_ANSWER : OFFLINE_ANSWER;
      return decodeWire(got.bytes) as GitAnswer<unknown>;
    },

    gitArchive: async (localId, commit, signal) => {
      try {
        const wire = encodeWire({ op: ARCHIVE_OP, args: [commit] });
        const response = await gitPost(localId, wire, signal);
        const tarball = response.headers.get('content-type') === ARCHIVE_TYPE;
        if (tarball && response.body) return { ok: true, value: response.body };
        return decodeWire(new Uint8Array(await response.arrayBuffer())) as GitAnswer<never>;
      } catch {
        return signal?.aborted ? CANCELLED_ANSWER : OFFLINE_ANSWER;
      }
    },

    writerCall: async <T>(
      localId: string,
      browser: string | null,
      call: Record<string, unknown>,
    ) => {
      try {
        const response = await http(
          urlFor('/app/writer'),
          requestInit('POST', authHeaders({ 'content-type': 'application/json' }), {
            body: JSON.stringify({ notebook: localId, browser, call }),
          }),
        );
        return (await response.json()) as GitAnswer<T>;
      } catch {
        return OFFLINE_ANSWER;
      }
    },

    analyticsCall: async <T>(
      browser: string,
      os: string,
      call: Record<string, unknown>,
      keepalive = false,
    ) => {
      try {
        const response = await http(
          urlFor('/app/analytics'),
          requestInit('POST', authHeaders({ 'content-type': 'application/json' }), {
            body: JSON.stringify({ browser, os, call }),
            ...(keepalive ? { keepalive: true } : {}),
          }),
        );
        if (!response.ok) return { ok: false };
        const body = (await response.json().catch(() => null)) as {
          ok?: boolean;
          value?: T;
        } | null;
        return body?.ok ? { ok: true, value: body.value as T } : { ok: false };
      } catch {
        return { ok: false };
      }
    },

    clipHost: (screenshots) => {
      const host: ClipHost = {
        page: async (url): Promise<ClipPageAnswer> => {
          const response = await clipPost('page', { url });
          if (!isOctetStream(response)) return clipRefusalIn(response);
          return {
            ok: true,
            url: decodeClipHeader(response, 'x-penmoss-clip-url') || url,
            contentType: decodeClipHeader(response, 'x-penmoss-clip-type') || null,
            bytes: new Uint8Array(await response.arrayBuffer()),
          };
        },
        picture: async (url): Promise<ClipPictureAnswer> => {
          const response = await clipPost('picture', { url });
          if (!isOctetStream(response)) return clipRefusalIn(response);
          return { ok: true, bytes: new Uint8Array(await response.arrayBuffer()) };
        },
      };
      if (!screenshots) return host;
      return {
        ...host,
        render: async (url, want): Promise<ClipRenderAnswer> => {
          const response = await clipPost('render', {
            url,
            html: want.html,
            screenshot: want.screenshot,
          });
          const answer = (await response?.json().catch(() => null)) as {
            ok?: unknown;
            url?: unknown;
            html?: unknown;
            shot?: { jpeg?: unknown; cut?: unknown } | null;
          } | null;
          if (answer?.ok !== true || typeof answer.url !== 'string') {
            return clipRefusalIn(new Response(JSON.stringify(answer)));
          }
          const jpeg = typeof answer.shot?.jpeg === 'string' ? answer.shot.jpeg : null;
          return {
            ok: true,
            url: answer.url,
            html: typeof answer.html === 'string' ? answer.html : null,
            shot: jpeg
              ? {
                  bytes: fromBase64(jpeg),
                  cut: answer.shot?.cut === true,
                }
              : null,
          };
        },
      };
    },

    signFrameGrant: async (request) => {
      try {
        const response = await http(
          urlFor('/app/frame-grant'),
          requestInit('POST', authHeaders({ 'content-type': 'application/json' }), {
            body: JSON.stringify(request),
          }),
        );
        return response.ok
          ? ((await response.json()) as { readonly url: string; readonly token: string })
          : null;
      } catch {
        return null;
      }
    },

    signOut: async (browser) => {
      try {
        const response = await http(
          urlFor('/app/sign-out'),
          requestInit('POST', authHeaders({ 'content-type': 'application/json' }), {
            body: JSON.stringify(browser ? { browser } : {}),
          }),
        );
        return response.ok;
      } catch {
        return false;
      }
    },

    listExtensions: async () => {
      try {
        const response = await http(urlFor('/app/extensions'), requestInit('GET', readHeaders()));
        if (!response.ok) return null;
        const body = (await response.json().catch(() => null)) as {
          ok?: boolean;
          value?: readonly ExtensionTokenSummary[];
        } | null;
        return body?.ok && Array.isArray(body.value) ? body.value : null;
      } catch {
        return null;
      }
    },

    revokeExtension: async (id) => {
      try {
        const response = await http(
          urlFor('/app/extensions/revoke'),
          requestInit('POST', authHeaders({ 'content-type': 'application/json' }), {
            body: JSON.stringify({ id }),
          }),
        );
        return response.ok;
      } catch {
        return false;
      }
    },
  };
}
