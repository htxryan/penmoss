/**
 * Penmoss's one GitHub REST client (PEN-225): the headers every call sends, the call itself, and
 * what GitHub said when it refused, read the same way for feedback, the git notebooks' transport,
 * Browse GitHub and the relay. Each caller keeps its own error type and words; what a refusal is
 * (GitHub's message, a rate limit, when to try again) is decided here once.
 *
 * Platform-free: an injected `fetch` (the global one, Electron's `net.fetch`, or a test's fake).
 */

/** GitHub's REST API, unless a caller points at a fake. */
export const GITHUB_API = 'https://api.github.com';

/**
 * The headers every GitHub REST call sends: GitHub's JSON, the API version Penmoss is written
 * against, a user agent (GitHub refuses a request without one) and the token when there is one.
 */
function githubHeaders(userAgent: string, token?: string | null): Record<string, string> {
  return {
    accept: 'application/vnd.github+json',
    'x-github-api-version': '2022-11-28',
    'user-agent': userAgent,
    ...(token ? { authorization: `Bearer ${token}` } : {}),
  };
}

/** A GitHub answer as this module reads it: `Response`, Electron's, and tests' fakes all fit. */
export interface GitHubResponse {
  readonly status: number;
  readonly headers: { get(name: string): string | null };
  json(): Promise<unknown>;
  text?(): Promise<string>;
}

/** One call's request: its method, a JSON body or a file, and an Accept other than GitHub's JSON. */
export interface GitHubRequest {
  readonly userAgent: string;
  readonly token?: string | null;
  readonly method?: string;
  /** Sent as JSON. */
  readonly body?: unknown;
  /** Sent as it is, with its type and length (an upload); in place of [body]. */
  readonly file?: { readonly data: Blob; readonly type: string };
  readonly accept?: string;
  /** 'manual' or 'error' so a token is never carried to wherever a redirect points. */
  readonly redirect?: 'manual' | 'error';
  readonly signal?: AbortSignal;
}

/** The `fetch` options a GitHub call sends. */
export interface GitHubInit {
  readonly method: string;
  readonly headers: Record<string, string>;
  readonly body?: string | Blob;
  readonly redirect?: 'manual' | 'error';
  readonly signal?: AbortSignal;
}

/** The `fetch` options for [request]: the headers, and the body as JSON or the file as it is. */
export function githubInit(request: GitHubRequest): GitHubInit {
  const headers = githubHeaders(request.userAgent, request.token);
  if (request.accept) headers['accept'] = request.accept;
  let body: string | Blob | undefined;
  if (request.file) {
    headers['content-type'] = request.file.type;
    headers['content-length'] = String(request.file.data.size);
    body = request.file.data;
  } else if (request.body !== undefined) {
    headers['content-type'] = 'application/json';
    body = JSON.stringify(request.body);
  }
  return {
    method: request.method ?? 'GET',
    headers,
    ...(body !== undefined ? { body } : {}),
    ...(request.redirect ? { redirect: request.redirect } : {}),
    ...(request.signal ? { signal: request.signal } : {}),
  };
}

/** What GitHub said when it refused a call. */
export interface GitHubRefusal {
  readonly status: number;
  /** GitHub's `message`, or the body's text when it is not JSON; at most 500 characters. */
  readonly message: string;
  /** The first of GitHub's `errors`: its message, else its code; empty without one. */
  readonly detail: string;
  /** A primary rate limit (none left) or a secondary one (a 429, or a 403 that says so). */
  readonly limited: boolean;
  /** Seconds to wait, from `Retry-After`; null without it. */
  readonly retryAfter: number | null;
  /** When the primary limit resets (seconds since 1970), from `x-ratelimit-reset`; null without it. */
  readonly reset: number | null;
}

const MESSAGE_MAX = 500;

/** Reads a refusal's body and headers. Never throws. */
export async function githubRefusal(response: GitHubResponse): Promise<GitHubRefusal> {
  let body: unknown = null;
  let text = '';
  try {
    if (response.text) {
      text = await response.text();
      body = JSON.parse(text);
    } else {
      body = await response.json();
    }
  } catch {
    // Not JSON (or no body): the text, if there was one, is what GitHub said.
  }
  const parsed = (typeof body === 'object' && body !== null ? body : {}) as {
    message?: unknown;
    errors?: Array<{ message?: unknown; code?: unknown }>;
  };
  const message = (typeof parsed.message === 'string' ? parsed.message : text).slice(
    0,
    MESSAGE_MAX,
  );
  const first = Array.isArray(parsed.errors)
    ? (parsed.errors.find((each) => typeof each?.message === 'string') ?? parsed.errors[0])
    : undefined;
  const detail =
    typeof first?.message === 'string'
      ? first.message
      : typeof first?.code === 'string'
        ? first.code
        : '';
  const after = Number(response.headers.get('retry-after'));
  const retryAfter = Number.isFinite(after) && after > 0 ? Math.ceil(after) : null;
  const resetAt = Number(response.headers.get('x-ratelimit-reset'));
  const status = response.status;
  const limited =
    status === 429 ||
    (status === 403 &&
      (response.headers.get('x-ratelimit-remaining') === '0' ||
        retryAfter !== null ||
        /rate limit|abuse/i.test(`${message} ${detail}`)));
  return {
    status,
    message,
    detail,
    limited,
    retryAfter,
    reset: Number.isFinite(resetAt) && resetAt > 0 ? resetAt : null,
  };
}

/** A call's outcome: GitHub's answer, no answer at all, or a refusal read. */
export type GitHubAnswer<R extends GitHubResponse> =
  | { readonly kind: 'answered'; readonly response: R }
  | { readonly kind: 'unreached'; readonly error: unknown }
  | { readonly kind: 'refused'; readonly refusal: GitHubRefusal };

/**
 * One GitHub REST call: [url] with [request]'s headers and body, through [fetcher]. An answer
 * whose status [accepts] (2xx unless given) is `answered`; any other is read as a refusal; a
 * call that never got an answer (offline, a timeout, a redirect refused) is `unreached`.
 */
export async function githubCall<R extends GitHubResponse>(
  fetcher: (url: string, init: GitHubInit) => Promise<R>,
  url: string,
  request: GitHubRequest,
  accepts: (status: number) => boolean = (status) => status >= 200 && status < 300,
): Promise<GitHubAnswer<R>> {
  let response: R;
  try {
    response = await fetcher(url, githubInit(request));
  } catch (error) {
    return { kind: 'unreached', error };
  }
  if (accepts(response.status)) return { kind: 'answered', response };
  return { kind: 'refused', refusal: await githubRefusal(response) };
}
