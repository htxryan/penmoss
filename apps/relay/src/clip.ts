/**
 * Web clips in the browser app (PEN-213 T4, A1765): the relay fetches a clip's page, its pictures
 * and, where it has Cloudflare's Browser Rendering (`BROWSER`), a full-length screenshot, since
 * the app's policy lets the page fetch nothing itself. The Mac's main process does the same on a
 * Mac (`apps/desktop/src/clip.ts`); both check every address with core's `ClipGuard`.
 *
 * - `POST /app/clip/page` `{ url }`: the page's bytes, its final address and type in headers.
 * - `POST /app/clip/picture` `{ url }`: one of its pictures' bytes.
 * - `POST /app/clip/render` `{ url, html, screenshot }`: the page drawn by Browser Rendering.
 *
 * Only for the owner, signed in, with the session's call token. Every name is resolved over
 * HTTPS and each address checked, at each redirect (at most 5); no cookies or sign-ins go with a
 * request. A session clips at most 60 pages an hour (a page asked for twice counts once), and a
 * picture only while it has clipped a page that hour. A refusal is JSON, `{ ok: false, reason }`.
 */
import { CLIP_LIMITS, isPageType, type ClipReason, type ClipRefusal } from '@penmoss/core/clip';
import { ClipGuard, Collected, type Resolve } from '@penmoss/core/clip-guard';
import { appJson, appRefusal } from './answers';
import { sameLogin, type RelayBasics } from './config';
import { clipRender, type Launch } from './clip-render';
import { readExtensionAuth } from './extension-auth';
import { callIsOwn, readSession } from './session';
import type { LoginEnv } from './store';

/** Pages one session may clip in an hour. */
export const CLIPS_AN_HOUR = 60;
/** Pictures an extension bearer token may fetch in an hour without calling `/app/clip/page`. */
const EXTENSION_PICTURES_AN_HOUR = CLIPS_AN_HOUR * 20;
/** Pictures larger than this are refused, as on the Mac. */
const PICTURE_BYTES = 20 * 1024 * 1024;
/** A browser's user agent: some sites turn away anything else. */
const CLIP_USER_AGENT =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/142.0.0.0 Safari/537.36';
const DNS = 'https://cloudflare-dns.com/dns-query';

/** The headers a fetched page's answer carries its address and type in. */
const CLIP_URL_HEADER = 'x-penmoss-clip-url';
const CLIP_TYPE_HEADER = 'x-penmoss-clip-type';

/** A name's addresses, A and AAAA, from Cloudflare's DNS over HTTPS. */
const resolveOverHttps: Resolve = async (host) => {
  const ask = async (type: 'A' | 'AAAA') => {
    const response = await fetch(`${DNS}?name=${encodeURIComponent(host)}&type=${type}`, {
      headers: { accept: 'application/dns-json' },
      signal: AbortSignal.timeout(5000),
    });
    if (!response.ok) throw new Error(`DNS answered ${response.status}`);
    const answer = await response.json<{
      readonly Status?: number;
      readonly Answer?: readonly { readonly type: number; readonly data: string }[];
    }>();
    if (answer.Status !== 0) throw new Error(`DNS status ${answer.Status}`);
    // CNAMEs come first in the answer: only the addresses count.
    return (answer.Answer ?? []).filter((each) => each.type === 1 || each.type === 28);
  };
  const found = (await Promise.all([ask('A'), ask('AAAA')])).flat().map((each) => each.data);
  if (found.length === 0) throw new Error(`${host} has no address`);
  return found;
};

/** The guard for a call: loopback only for the e2e suite, on a relay at this computer's address. */
function guardFor(env: LoginEnv, url: URL, resolve: Resolve = resolveOverHttps): ClipGuard {
  const local = url.hostname === 'localhost' || url.hostname === '127.0.0.1';
  return new ClipGuard(resolve, local && env.PENMOSS_TEST_CLIP_LOCAL === '1');
}

const refused = (reason: ClipReason, status?: number): ClipRefusal =>
  status === undefined ? { ok: false, reason } : { ok: false, reason, status };

type Got =
  | {
      readonly ok: true;
      readonly url: string;
      readonly contentType: string | null;
      readonly bytes: Uint8Array | null;
    }
  | ClipRefusal;

/** `address`, its redirects followed here, each new address checked before it is asked for. */
async function guardedGet(
  guard: ClipGuard,
  address: string,
  accept: string,
  limit: number,
  ms: number,
): Promise<Got> {
  const signal = AbortSignal.timeout(ms);
  let url = address;
  try {
    for (let hop = 0; ; hop++) {
      const early = await guard.check(url);
      if (early) return refused(early);
      const response = await fetch(url, {
        redirect: 'manual',
        headers: { accept, 'user-agent': CLIP_USER_AGENT },
        signal,
      });
      const location = response.headers.get('location');
      if (response.status >= 300 && response.status < 400 && location) {
        await response.body?.cancel();
        if (hop >= CLIP_LIMITS.redirects) return refused('redirects');
        url = new URL(location, url).href;
        continue;
      }
      const contentType = response.headers.get('content-type');
      if (response.status < 200 || response.status >= 300) {
        await response.body?.cancel();
        return refused('status', response.status);
      }
      return { ok: true, url, contentType, bytes: await readAtMost(response, limit) };
    }
  } catch {
    return refused(signal.aborted ? 'timeout' : 'network');
  }
}

/** The body, or null once it is longer than `limit`. */
async function readAtMost(response: Response, limit: number): Promise<Uint8Array | null> {
  const declared = Number(response.headers.get('content-length') ?? NaN);
  if (declared > limit) {
    await response.body?.cancel();
    return null;
  }
  const body = new Collected(limit);
  const reader = response.body?.getReader();
  if (!reader) return body.bytes();
  for (;;) {
    const { done, value } = (await reader.read()) as ReadableStreamReadResult<Uint8Array>;
    if (done) return body.bytes();
    if (!body.add(value)) {
      await reader.cancel();
      return null;
    }
  }
}

/** Counts a page against the caller's hour; false when the hour's clips are used up. */
async function counted(
  kv: KVNamespace,
  subjectId: string,
  url: string,
  limit = CLIPS_AN_HOUR,
): Promise<boolean> {
  const key = `clips:${subjectId}`;
  const hour = Math.floor(Date.now() / 3_600_000);
  const stored = await kv.get<{ hour: number; pages: string[] }>(key, 'json');
  const pages = stored?.hour === hour ? stored.pages : [];
  // A digest of the address: what was clipped isn't kept, only that it was.
  const id = await digest(url);
  if (pages.includes(id)) return true;
  if (pages.length >= limit) return false;
  await kv.put(key, JSON.stringify({ hour, pages: [...pages, id] }), { expirationTtl: 7200 });
  return true;
}

/** Whether the session has clipped a page this hour: its pictures may be fetched. */
async function clipping(kv: KVNamespace, subjectId: string): Promise<boolean> {
  const stored = await kv.get<{ hour: number; pages: string[] }>(`clips:${subjectId}`, 'json');
  return stored?.hour === Math.floor(Date.now() / 3_600_000) && stored.pages.length > 0;
}

async function digest(text: string): Promise<string> {
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(hash).slice(0, 12)]
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

const refusalAnswer = (refusal: ClipRefusal, headers: Record<string, string> = {}) =>
  appJson(200, refusal, headers);

const bytesAnswer = (bytes: Uint8Array, headers: Record<string, string> = {}) =>
  new Response(bytes, {
    headers: {
      'content-type': 'application/octet-stream',
      'cache-control': 'no-store',
      'x-content-type-options': 'nosniff',
      ...headers,
    },
  });

/** Everything under `/app/clip/`, POST only. */
export async function clipRoute(
  request: Request,
  url: URL,
  env: LoginEnv,
  basics: RelayBasics,
  launch: Launch | null = env.BROWSER ? browserRendering(env.BROWSER) : null,
): Promise<Response> {
  let subjectId: string;
  let isExtension = false;
  let cors: Record<string, string> = {};

  const extAuth = await readExtensionAuth(env.OAUTH_KV, request, basics);
  if (extAuth.kind === 'invalid') {
    return appRefusal(extAuth.status, extAuth.code, extAuth.message, extAuth.corsHeaders);
  }
  if (extAuth.kind === 'extension') {
    subjectId = `ext:${extAuth.record.id}`;
    isExtension = true;
    cors = extAuth.corsHeaders;
  } else {
    const session = await readSession(env.OAUTH_KV, request);
    if (!session || !sameLogin(session.login, basics.owner)) {
      return appRefusal(401, 'signed_out', 'Sign in again.');
    }
    if (!callIsOwn(request, session)) return appRefusal(403, 'not_own', 'Not from this page.');
    subjectId = session.id;
  }

  const body = (await request.json().catch(() => null)) as {
    url?: unknown;
    html?: unknown;
    screenshot?: unknown;
  } | null;
  const address = typeof body?.url === 'string' ? body.url : '';
  if (!address || address.length > CLIP_LIMITS.address) {
    return refusalAnswer(refused('scheme'), cors);
  }
  const guard = guardFor(env, url);

  switch (url.pathname) {
    case '/app/clip/page': {
      if (!(await counted(env.OAUTH_KV, subjectId, address))) {
        return refusalAnswer(refused('busy'), cors);
      }
      const got = await guardedGet(
        guard,
        address,
        'text/html,application/xhtml+xml;q=0.9,*/*;q=0.5',
        CLIP_LIMITS.pageBytes,
        CLIP_LIMITS.pageMs,
      );
      if (!got.ok) return refusalAnswer(got, cors);
      if (!isPageType(got.contentType)) return refusalAnswer(refused('type'), cors);
      if (!got.bytes) return refusalAnswer(refused('size'), cors);
      return bytesAnswer(got.bytes, {
        ...cors,
        [CLIP_URL_HEADER]: encodeURIComponent(got.url),
        [CLIP_TYPE_HEADER]: encodeURIComponent(got.contentType ?? ''),
      });
    }
    case '/app/clip/picture': {
      // Extensions read the rendered tab directly instead of calling `/app/clip/page`, so they
      // have their own hourly picture quota; cookie sessions still require a clipped page first.
      const allowed = isExtension
        ? await counted(env.OAUTH_KV, `${subjectId}:pic`, address, EXTENSION_PICTURES_AN_HOUR)
        : await clipping(env.OAUTH_KV, subjectId);
      if (!allowed) return refusalAnswer(refused('busy'), cors);
      const got = await guardedGet(guard, address, 'image/*', PICTURE_BYTES, CLIP_LIMITS.pictureMs);
      if (!got.ok) return refusalAnswer(got, cors);
      if (!got.bytes) return refusalAnswer(refused('size'), cors);
      return bytesAnswer(got.bytes, cors);
    }
    case '/app/clip/render': {
      if (!launch) return refusalAnswer(refused('screenshot'), cors);
      if (!(await counted(env.OAUTH_KV, subjectId, address))) {
        return refusalAnswer(refused('busy'), cors);
      }
      const drawn = await clipRender(launch, guard, address, {
        html: body?.html === true,
        screenshot: body?.screenshot === true,
      });
      if (!drawn.ok) return refusalAnswer(drawn, cors);
      return appJson(
        200,
        {
          ok: true,
          url: drawn.url,
          html: drawn.html,
          shot: drawn.shot ? { jpeg: toBase64(drawn.shot.bytes), cut: drawn.shot.cut } : null,
        },
        cors,
      );
    }
    default:
      return appRefusal(404, 'not_found', 'No such call.', cors);
  }
}

/** Browser Rendering's browser, through `@cloudflare/puppeteer`, loaded only when it is used. */
function browserRendering(binding: BrowserRun): Launch {
  return async () => {
    const { default: puppeteer } = await import('@cloudflare/puppeteer');
    return puppeteer.launch(binding);
  };
}

function toBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let at = 0; at < bytes.length; at += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(at, at + 0x8000));
  }
  return btoa(binary);
}
