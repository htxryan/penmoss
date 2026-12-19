/**
 * Penmoss links (PEN-351, PEN-353, PEN-354): custom `penmoss://` deep links, verified
 * Universal / App Links (`https://app.penmoss.app/app/notes/<id>` and
 * `https://mcp.penmoss.app/app/notes/<id>`), and self-hosted relay `/app/notes/<id>` URLs.
 * Every parser here is pure and validates IDs strictly: a link only ever opens a note or capture.
 */
import { isShortNoteRef } from './note-ref';

const NOTE_ID = /^[0-9A-HJKMNP-TV-Z]{26}$/i;

/** Hosts that carry verified macOS Universal Links and Android App Links for Penmoss. */
const UNIVERSAL_LINK_HOSTS: ReadonlySet<string> = new Set(['app.penmoss.app', 'mcp.penmoss.app']);

export type ParsedPenmossLink =
  | { readonly kind: 'capture' }
  | { readonly kind: 'note'; readonly id: string; readonly fragment: string | null };

function decodeSegment(raw: string): string | null {
  try {
    return decodeURIComponent(raw);
  } catch {
    return null;
  }
}

/** Cleans a URL `#hash` into a fragment string (without `#`), or null when empty. */
function parseFragment(hash: string): string | null {
  const raw = hash.startsWith('#') ? hash.slice(1) : hash;
  if (!raw) return null;
  const decoded = decodeSegment(raw) ?? raw;
  let cleaned = '';
  for (const ch of decoded) {
    const code = ch.charCodeAt(0);
    if (code >= 0x20 && code !== 0x7f) cleaned += ch;
  }
  const trimmed = cleaned.trim();
  return trimmed || null;
}

/** In-app route path for a note with an optional `#fragment`. */
export function noteRoutePath(id: string, fragment?: string | null): string {
  const base = `/notes/${id.toUpperCase()}`;
  return fragment ? `${base}#${encodeURIComponent(fragment)}` : base;
}

/** Custom-scheme deep link (`penmoss://note/<id>[#<fragment>]`). */
export function penmossDeepLink(id: string, fragment?: string | null): string {
  const base = `penmoss://note/${id.toUpperCase()}`;
  return fragment ? `${base}#${encodeURIComponent(fragment)}` : base;
}

/** Relay browser URL for a note (`<origin>/app/notes/<id>[#<fragment>]`). */
export function relayNoteUrl(origin: string, id: string, fragment?: string | null): string {
  const base = `${origin.replace(/\/+$/, '')}/app/notes/${id}`;
  return fragment ? `${base}#${encodeURIComponent(fragment)}` : base;
}

function isLocalHost(hostname: string): boolean {
  return hostname === 'localhost' || hostname === '127.0.0.1' || hostname === '[::1]';
}

/** Normalises a user-entered Relay URL to its origin (`https://app.penmoss.app`), or null. */
export function normalizeRelayUrl(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const withScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
  let url: URL;
  try {
    url = new URL(withScheme);
  } catch {
    return null;
  }
  if (url.protocol === 'https:') return url.origin;
  if (url.protocol === 'http:' && isLocalHost(url.hostname)) return url.origin;
  return null;
}

/** Matches `/app/notes/<ULID|shortRef>` on any HTTPS (or localhost HTTP) relay URL. */
export function parseAnyRelayNoteUrl(
  raw: string,
): { readonly id: string; readonly fragment: string | null; readonly origin: string } | null {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && isLocalHost(url.hostname))) {
    return null;
  }
  const parts = url.pathname.split('/').filter((part) => part !== '');
  if (parts.length !== 3 || parts[0] !== 'app' || parts[1] !== 'notes') return null;
  const id = decodeSegment(parts[2]!);
  if (!id || (!NOTE_ID.test(id) && !isShortNoteRef(id))) return null;
  return { id: id.toUpperCase(), fragment: parseFragment(url.hash), origin: url.origin };
}

/**
 * Parses a deep link (`penmoss://note/<id>[#frag]`, `penmoss://capture`) or a verified
 * Universal/App Link (`https://app.penmoss.app/app/notes/<id>[#frag]`,
 * `https://mcp.penmoss.app/app/notes/<id>[#frag]`, or any origin in `extraRelayOrigins`).
 */
export function parseDeepLinkUrl(
  link: string,
  extraRelayOrigins: readonly string[] = [],
): ParsedPenmossLink | null {
  let url: URL;
  try {
    url = new URL(link);
  } catch {
    return null;
  }
  if (url.protocol === 'penmoss:') {
    const parts = url.pathname.split('/').filter((part) => part !== '');
    if (url.hostname === 'capture' && parts.length === 0) return { kind: 'capture' };
    if (url.hostname === 'note' && parts.length === 1) {
      const id = decodeSegment(parts[0]!);
      if (!id || (!NOTE_ID.test(id) && !isShortNoteRef(id))) return null;
      return { kind: 'note', id: id.toUpperCase(), fragment: parseFragment(url.hash) };
    }
    return null;
  }
  const relay = parseAnyRelayNoteUrl(link);
  if (!relay) return null;
  const host = url.hostname.toLowerCase();
  if (UNIVERSAL_LINK_HOSTS.has(host)) {
    return { kind: 'note', id: relay.id, fragment: relay.fragment };
  }
  if (extraRelayOrigins.some((origin) => normalizeRelayUrl(origin) === relay.origin)) {
    return { kind: 'note', id: relay.id, fragment: relay.fragment };
  }
  return null;
}
