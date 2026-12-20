/**
 * Portable base64 and base64url encoding/decoding for byte arrays across browsers, Workers,
 * Electron, and Node (no `Buffer` dependency; chunked at 32 KB so large images and files never
 * hit `String.fromCharCode` argument limits).
 */

const CHUNK = 0x8000;

/** Encodes `bytes` as standard base64. */
export function toBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i += CHUNK) {
    binary += String.fromCharCode(...bytes.subarray(i, i + CHUNK));
  }
  return btoa(binary);
}

/** Decodes standard base64 (ignoring ASCII whitespace) into a `Uint8Array<ArrayBuffer>`. */
export function fromBase64(text: string): Uint8Array<ArrayBuffer> {
  const binary = atob(text.replace(/\s+/g, ''));
  const out = new Uint8Array(new ArrayBuffer(binary.length));
  for (let i = 0; i < binary.length; i += 1) out[i] = binary.charCodeAt(i);
  return out;
}

/** Encodes `bytes` as unpadded base64url (`-`, `_`, no `=`). */
export function toBase64Url(bytes: Uint8Array): string {
  return toBase64(bytes).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/** Decodes base64url (padded or unpadded) into a `Uint8Array<ArrayBuffer>`. */
export function fromBase64Url(text: string): Uint8Array<ArrayBuffer> {
  const std = text.replace(/-/g, '+').replace(/_/g, '/');
  const padded = std + '='.repeat((4 - (std.length % 4)) % 4);
  return fromBase64(padded);
}
