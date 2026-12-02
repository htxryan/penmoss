/**
 * Which addresses a web clip may reach (PEN-213): http and https on the public internet only,
 * every name resolved and every address it gives checked (`public-address.ts`, the rules
 * Android's web pictures use). The Mac app's clip session and the relay's clip calls run every
 * request through it: the page, each redirect, each picture and everything a hidden window
 * loads. The caller gives the resolver (Node's DNS on the Mac, DNS over HTTPS at the relay).
 */
import type { ClipReason } from './clip';
import { clipUrl, isPublicAddress } from './public-address';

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
