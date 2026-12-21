/**
 * Which addresses a web clip may reach (PEN-213): http and https on the public internet only,
 * every name resolved and every address it gives checked (`public-address.ts`, the rules
 * Android's web pictures use). The Mac app's clip session and the relay's clip calls run every
 * request through it: the page, each redirect, each picture and everything a hidden window
 * loads. The caller gives the resolver (Node's DNS on the Mac, DNS over HTTPS at the relay).
 */
import { CLIP_LIMITS, type ClipReason, type ClipRefusal } from './clip';
import { clipUrl, isPublicAddress } from './public-address';

/** Maximum picture size fetched by web clippers (20 MB). */
export const CLIP_PICTURE_BYTES = 20 * 1024 * 1024;

/** Standard browser User-Agent sent by server/CLI web clippers. */
export const CLIP_USER_AGENT =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/142.0.0.0 Safari/537.36';

/** Resolves a host name to its addresses. */
export type Resolve = (host: string) => Promise<readonly string[]>;

const LOOPBACK = new Set(['127.0.0.1', '::1']);

export class ClipGuard {
  private readonly names = new Map<string, { at: number; reason: ClipReason | null }>();

  constructor(
    private readonly resolve: Resolve,
    /** A test suite's own fixture site on this computer (the Mac's dev builds, the relay's e2e). */
    private readonly allowLoopback = false,
    private readonly now: () => number = Date.now,
  ) {}

  /** Why `address` may not be fetched, or null when it may. */
  async check(address: string): Promise<ClipReason | null> {
    let url: URL;
    try {
      url = new URL(address);
    } catch {
      return 'scheme';
    }
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return 'scheme';
    const host = url.hostname.replace(/^\[|\]$/g, '');
    if (this.allowLoopback && (LOOPBACK.has(host) || host === 'localhost')) return null;
    if (!clipUrl(address)) return 'address';
    if (/^[\d.]+$/.test(host) || host.includes(':')) return null; // A public address, checked.
    const cached = this.names.get(host);
    if (cached && this.now() - cached.at < 60_000) return cached.reason;
    let reason: ClipReason | null;
    try {
      const addresses = await this.resolve(host);
      reason =
        addresses.length > 0 && addresses.every((each) => isPublicAddress(each)) ? null : 'address';
    } catch {
      reason = 'network';
    }
    this.names.set(host, { at: this.now(), reason });
    return reason;
  }
}

/** A body read in chunks, at most `limit` bytes: `add` says false once it is longer. */
export class Collected {
  private readonly parts: Uint8Array[] = [];
  private size = 0;

  constructor(private readonly limit: number) {}

  add(chunk: Uint8Array): boolean {
    this.size += chunk.byteLength;
    if (this.size > this.limit) return false;
    this.parts.push(chunk);
    return true;
  }

  bytes(): Uint8Array {
    const out = new Uint8Array(this.size);
    let at = 0;
    for (const part of this.parts) {
      out.set(part, at);
      at += part.byteLength;
    }
    return out;
  }
}

/** One single-hop HTTP answer before redirect following: either a redirect target or a status+body. */
export type ClipHopAnswer =
  | { readonly redirect: string }
  | {
      readonly status: number;
      readonly contentType: string | null;
      readonly bytes: Uint8Array | null;
    };

export type ClipHop = (url: string, limit: number, signal: AbortSignal) => Promise<ClipHopAnswer>;

export type GuardedClipResult =
  | {
      readonly ok: true;
      readonly url: string;
      readonly contentType: string | null;
      readonly bytes: Uint8Array | null;
    }
  | ClipRefusal;

/** Reads a Fetch Response body up to `limit` bytes, returning `null` if it exceeds `limit`. */
export async function readResponseAtMost(
  response: Response,
  limit: number,
): Promise<Uint8Array | null> {
  const declared = Number(response.headers.get('content-length') ?? NaN);
  if (declared > limit) {
    await response.body?.cancel();
    return null;
  }
  const body = new Collected(limit);
  const reader = response.body?.getReader() as
    { read(): Promise<{ done: boolean; value?: Uint8Array }>; cancel(): Promise<void> } | undefined;
  if (!reader) return body.bytes();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return body.bytes();
    if (value && !body.add(value)) {
      await reader.cancel();
      return null;
    }
  }
}

/** Standard `fetch` single-hop transport for `guardedClipGet` (manual redirects, bounded read). */
export function fetchClipHop(
  http: typeof fetch,
  headers?: Readonly<Record<string, string>>,
): ClipHop {
  return async (url, limit, signal) => {
    const response = await http(url, {
      redirect: 'manual',
      ...(headers ? { headers } : {}),
      signal,
    });
    const location = response.headers.get('location');
    if (response.status >= 300 && response.status < 400 && location) {
      await response.body?.cancel();
      return { redirect: location };
    }
    const contentType = response.headers.get('content-type');
    if (response.status < 200 || response.status >= 300) {
      await response.body?.cancel();
      return { status: response.status, contentType, bytes: null };
    }
    return {
      status: response.status,
      contentType,
      bytes: await readResponseAtMost(response, limit),
    };
  };
}

const refused = (reason: ClipReason, status?: number): ClipRefusal =>
  status === undefined ? { ok: false, reason } : { ok: false, reason, status };

/**
 * Fetches `url` through `guard`, checking every redirect hop against public-address rules and
 * enforcing `CLIP_LIMITS.redirects`, byte `limit`, and `timeoutMs`. Shared by desktop, relay,
 * and CLI native host.
 */
export async function guardedClipGet(options: {
  readonly guard: ClipGuard;
  readonly url: string;
  readonly limit: number;
  readonly timeoutMs: number;
  readonly hop: ClipHop;
  readonly mapError?: (error: unknown, signal: AbortSignal) => ClipRefusal;
}): Promise<GuardedClipResult> {
  const signal = AbortSignal.timeout(options.timeoutMs);
  let url = options.url;
  try {
    for (let hop = 0; ; hop += 1) {
      const early = await options.guard.check(url);
      if (early) return refused(early);
      const answered = await options.hop(url, options.limit, signal);
      if ('redirect' in answered) {
        if (hop >= CLIP_LIMITS.redirects) return refused('redirects');
        url = new URL(answered.redirect, url).href;
        continue;
      }
      if (answered.status < 200 || answered.status >= 300) {
        return refused('status', answered.status);
      }
      return { ok: true, url, contentType: answered.contentType, bytes: answered.bytes };
    }
  } catch (error) {
    if (options.mapError) return options.mapError(error, signal);
    return refused(signal.aborted ? 'timeout' : 'network');
  }
}
