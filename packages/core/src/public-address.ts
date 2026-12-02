/**
 * Whether an address is on the public internet (PEN-213): the rules Android's `RemotePictures`
 * has used since T47 for web pictures, as one list the Mac app and the relay share, so a web
 * clip never reaches this computer, the home network or a cloud's metadata service.
 *
 * Pure: it reads address strings and never looks a name up. A caller resolves a host name
 * itself and checks every address it gets, and checks again after each redirect.
 */

/** What a URL's host is, without a DNS lookup. */
export type HostKind =
  | { readonly kind: 'name' }
  | { readonly kind: 'refused' }
  | { readonly kind: 'address'; readonly bytes: Uint8Array };

const QUAD_PART = /^(0|[1-9]\d{0,2})$/;
const NUMERIC_LABEL = /^(0x[0-9a-f]*|\d+)$/i;

/**
 * A URL host (`example.com`, `93.184.216.34`, `[::1]`) as a name, an address, or a numeric form
 * refused outright: a host a resolver would take as an address (digits and dots, or one whose
 * every label is a number like `0x7f.1`) is an address only as a plain dotted quad.
 */
export function hostKind(host: string): HostKind {
  const bare = host.replace(/^\[/, '').replace(/\]$/, '');
  if (bare.includes(':')) {
    const bytes = parseV6(bare);
    return bytes ? { kind: 'address', bytes } : { kind: 'refused' };
  }
  const labels = bare.split('.');
  const numeric = /^[\d.]+$/.test(bare) || labels.every((label) => NUMERIC_LABEL.test(label));
  if (!numeric) return { kind: 'name' };
  if (labels.length !== 4 || !labels.every((part) => QUAD_PART.test(part) && Number(part) <= 255)) {
    return { kind: 'refused' };
  }
  return { kind: 'address', bytes: Uint8Array.from(labels.map(Number)) };
}

/** An IPv4 or IPv6 address as text (`10.0.0.1`, `::1`), or null when it is neither. */
function addressBytes(address: string): Uint8Array | null {
  const kind = hostKind(address);
  return kind.kind === 'address' ? kind.bytes : null;
}

/** Whether `address` (text, as DNS gives it) is a public internet address. */
export function isPublicAddress(address: string): boolean {
  const bytes = addressBytes(address);
  return bytes !== null && isPublicBytes(bytes);
}

/** Whether 4 or 16 address bytes are a public internet address. */
function isPublicBytes(b: Uint8Array): boolean {
  if (b.length === 4) return isPublicV4(b);
  if (b.length === 16) return isPublicV6(b);
  return false;
}

function isPublicV4(b: Uint8Array): boolean {
  const [a = 0, second = 0, third = 0] = b;
  if (a === 0 || a === 10 || a === 127) return false;
  if (a === 100 && second >= 64 && second <= 127) return false; // Carrier-grade NAT.
  if (a === 169 && second === 254) return false; // Link-local, cloud metadata.
  if (a === 172 && second >= 16 && second <= 31) return false;
  if (a === 192 && second === 168) return false;
  if (a === 192 && second === 0 && third === 0) return false;
  if (a === 198 && (second === 18 || second === 19)) return false; // Benchmarking.
  if (a >= 224) return false; // Multicast and reserved.
  return true;
}

function isPublicV6(b: Uint8Array): boolean {
  const at = (i: number) => b[i] ?? 0;
  if (b.every((byte) => byte === 0)) return false; // ::
  if (b.slice(0, 15).every((byte) => byte === 0) && at(15) === 1) return false; // ::1
  // Unique local (fc00::/7) and link-local (fe80::/10) are the home network's.
  if ((at(0) & 0xfe) === 0xfc || (at(0) === 0xfe && (at(1) & 0xc0) === 0x80)) return false;
  if (at(0) === 0xff) return false; // Multicast.
  const zeros = b.slice(0, 10).every((byte) => byte === 0);
  // ::ffff:a.b.c.d (mapped) and ::a.b.c.d (compatible): the IPv4 address decides.
  if (zeros && at(10) === 0xff && at(11) === 0xff) return isPublicV4(b.slice(12));
  if (zeros && at(10) === 0 && at(11) === 0) return false;
  // 64:ff9b::/96 (NAT64): the IPv4 address it carries decides.
  const nat64 = [0, 0x64, 0xff, 0x9b, 0, 0, 0, 0, 0, 0, 0, 0];
  if (nat64.every((byte, i) => at(i) === byte)) return isPublicV4(b.slice(12));
  // 64:ff9b:1::/48 (local-use NAT64) is a network's own.
  if (
    at(0) === 0 &&
    at(1) === 0x64 &&
    at(2) === 0xff &&
    at(3) === 0x9b &&
    at(4) === 0 &&
    at(5) === 1
  ) {
    return false;
  }
  // 2002::/16 (6to4) carries the IPv4 address it reaches.
  if (at(0) === 0x20 && at(1) === 0x02) return isPublicV4(b.slice(2, 6));
  // 2001:db8::/32 is for documentation only.
  if (at(0) === 0x20 && at(1) === 0x01 && at(2) === 0x0d && at(3) === 0xb8) return false;
  return true;
}

/** IPv6 text (with `::`, an embedded IPv4 tail, no zone) as 16 bytes, or null. */
function parseV6(text: string): Uint8Array | null {
  if (text.includes('%')) return null;
  let tail: number[] = [];
  let head = text;
  const v4 = /:(\d+\.\d+\.\d+\.\d+)$/.exec(text);
  if (v4) {
    const quad = hostKind(v4[1]!);
    if (quad.kind !== 'address') return null;
    tail = [(quad.bytes[0]! << 8) | quad.bytes[1]!, (quad.bytes[2]! << 8) | quad.bytes[3]!];
    // `::ffff:1.2.3.4` → `::ffff`; `::1.2.3.4` and `64:ff9b::1.2.3.4` keep their `::`.
    head = text.slice(0, v4.index);
    if (head.endsWith(':')) head += ':';
  }
  const halves = head.split('::');
  if (halves.length > 2) return null;
  const words = (part: string) => (part === '' ? [] : part.split(':'));
  const left = words(halves[0]!);
  const right = halves.length === 2 ? words(halves[1]!) : [];
  if (![...left, ...right].every((word) => /^[0-9a-f]{1,4}$/i.test(word))) return null;
  const count = left.length + right.length + tail.length;
  if (halves.length === 1 ? count !== 8 : count > 7) return null;
  const all = [
    ...left.map((w) => parseInt(w, 16)),
    ...Array<number>(8 - count).fill(0),
    ...right.map((w) => parseInt(w, 16)),
    ...tail,
  ];
  const out = new Uint8Array(16);
  all.forEach((word, i) => {
    out[i * 2] = word >> 8;
    out[i * 2 + 1] = word & 0xff;
  });
  return out;
}

/**
 * `address` as a URL a web clip may fetch, or null: http or https, no user name or password,
 * at most 4096 characters, and a host that is a name (resolved and checked by the caller) or a
 * public address. The URL parser has already read numeric hosts (`0x7f.1`, `3232235777`) as
 * the dotted quads they are, so those are judged as addresses.
 */
export function clipUrl(address: string): URL | null {
  if (address.length > 4096) return null;
  let url: URL;
  try {
    url = new URL(address);
  } catch {
    return null;
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
  if (url.username || url.password) return null;
  const host = url.hostname.replace(/\.$/, '').toLowerCase();
  if (!host || host === 'localhost' || host.endsWith('.localhost')) return null;
  const kind = hostKind(host);
  if (kind.kind === 'refused') return null;
  if (kind.kind === 'address' && !isPublicBytes(kind.bytes)) return null;
  return url;
}
