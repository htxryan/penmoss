/**
 * Extension identifiers for Chromium browsers and Firefox (PEN-254, A1900).
 *
 * Chrome, Edge, Brave, Arc, Vivaldi, Opera and Chromium all derive the extension ID from the
 * SHA-256 of the SPKI DER public key in `manifest.json`'s `key` field, so unpacked builds and
 * Chrome Web Store installs share one stable ID (`CHROME_EXTENSION_ID`).
 */
import { createHash } from 'node:crypto';

/** Public SPKI DER key (base64) pinned in Chrome/Chromium `manifest.json`. */
export const CHROME_EXTENSION_PUBLIC_KEY =
  'MIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEAsJdzfK97duAJ300jK9oK/tZUd/6opyiKmrvZkWPpkZe7/eqyHV/OIZ5jQlCOSOVMTn+Z/m8ZZwyxcHrU8YAgY8t9xH08cQf7hOrj6NOYTTep1Zlj16SNNWXWCM66u1pffdVs27cBSOUbp7WfAvIYy5k4EUQWU3O8i4sXWtxaDfF8LgH1H8YuRXV1r6OX6SqOEv5EDszzj7Xoxv7Vyr3Haely20MfaF7MCaYXLVMRpueNdJsOZSN2yve3Cb4f1u015Dw5dL7PKDiJd2P1Ba6+j9wFJHlFSoqh26blGTb9vCgVfzVvKVH6LHAV126a1pDlILST77bLBl5XivQttsHZ+QIDAQAB';

/** Deterministic 32-char Chromium extension ID derived from `CHROME_EXTENSION_PUBLIC_KEY`. */
export const CHROME_EXTENSION_ID = 'nlambbpobghbnplpogbgcijdjpjdiieb';

/** Firefox Add-ons (AMO) gecko ID for Firefox, Developer Edition, Nightly, Zen and LibreWolf. */
export const FIREFOX_EXTENSION_ID = 'extension@penmoss.app';

/** Computes Chromium's 32-letter (`a`–`p`) extension ID from a base64 SPKI DER public key. */
export function extensionIdFromPublicKey(base64Spki: string): string {
  const der = Buffer.from(base64Spki, 'base64');
  const digest = createHash('sha256').update(der).digest();
  let id = '';
  for (let i = 0; i < 16; i += 1) {
    const byte = digest[i]!;
    id += String.fromCharCode(97 + ((byte >> 4) & 0x0f));
    id += String.fromCharCode(97 + (byte & 0x0f));
  }
  return id;
}
