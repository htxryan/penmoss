/**
 * Which addresses a web clip may reach (PEN-213): http and https on the public internet only,
 * every name resolved and every address it gives checked (core's `public-address.ts`, the rules
 * Android's web pictures use). The clip session
 * runs every request through it: the page, each redirect, each picture and everything the
 * hidden window loads. No Electron here, so the unit tests run it with a stand-in resolver.
 */
import type { ClipReason } from '@penmoss/core/clip';
import { clipUrl, isPublicAddress } from '@penmoss/core/public-address';

/** Resolves a host name to its addresses (`dns.promises.lookup` with `all`). */
export type Resolve = (host: string) => Promise<readonly string[]>;

const LOOPBACK = new Set(['127.0.0.1', '::1']);

export class ClipGuard {
  private readonly names = new Map<string, { at: number; reason: ClipReason | null }>();

  constructor(
    private readonly resolve: Resolve,
    /** The test suite's own fixture site on this Mac (`PENMOSS_TEST_CLIP_LOCAL`, dev builds). */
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

/** What a failed load or fetch means, from Chromium's error (`net::ERR_…`). */
export function reasonOfError(message: string): ClipReason {
  if (/ERR_INTERNET_DISCONNECTED|ERR_NETWORK_CHANGED/.test(message)) return 'offline';
  if (/ERR_TIMED_OUT|ERR_CONNECTION_TIMED_OUT|TimeoutError|aborted/i.test(message))
    return 'timeout';
  if (/ERR_TOO_MANY_REDIRECTS/.test(message)) return 'redirects';
  if (/ERR_UNSAFE_PORT|ERR_DISALLOWED_URL_SCHEME|ERR_UNKNOWN_URL_SCHEME/.test(message)) {
    return 'scheme';
  }
  return 'network';
}

/** Reads a body, at most `limit` bytes: null when it is longer. */
export async function readAtMost(
  body: ReadableStream<Uint8Array> | null,
  limit: number,
): Promise<Uint8Array | null> {
  if (!body) return new Uint8Array();
  const reader = body.getReader();
  const parts: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > limit) {
      await reader.cancel();
      return null;
    }
    parts.push(value);
  }
  const out = new Uint8Array(size);
  let at = 0;
  for (const part of parts) {
    out.set(part, at);
    at += part.byteLength;
  }
  return out;
}
