/**
 * Browser extension identifiers shared across the extension build, the relay's allowlist
 * (`ALLOWED_EXTENSION_IDS`, A1901), and the Mac app's native messaging host manifests (T3).
 */

/** Pinned Chrome/Chromium extension ID derived from `CHROME_EXTENSION_PUBLIC_KEY` (A1899). */
export const CHROME_EXTENSION_ID = 'nlambbpobghbnplpogbgcijdjpjdiieb';

/** Firefox add-on Gecko ID (`browser_specific_settings.gecko.id`, A1899). */
export const FIREFOX_EXTENSION_ID = 'extension@penmoss.app';

/** Default `ALLOWED_EXTENSION_IDS` accepted by a Penmoss relay (A1901). */
export const DEFAULT_ALLOWED_EXTENSION_IDS: readonly string[] = [
  CHROME_EXTENSION_ID,
  FIREFOX_EXTENSION_ID,
];

/** Native messaging host identifier registered by the Mac app (A1910). */
export const NATIVE_HOST_NAME = 'app.penmoss.mac';

const CHROME_ID = /^[a-p]{32}$/;
const FIREFOX_EMAIL_ID = /^[A-Za-z0-9._-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$/;
const FIREFOX_UUID_ID = /^\{[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\}$/i;
const MOZ_ORIGIN =
  /^moz-extension:\/\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Whether `id` is a valid 32-character Chromium extension ID (`a`–`p`). */
export const isChromeExtensionId = (id: string): boolean => CHROME_ID.test(id);

/** Whether `id` is a valid Firefox Gecko add-on ID (`name@domain` or `{uuid}`). */
export const isFirefoxExtensionId = (id: string): boolean =>
  FIREFOX_EMAIL_ID.test(id) || FIREFOX_UUID_ID.test(id);

/** Whether `origin` is a well-formed Firefox `moz-extension://<uuid>` origin. */
export const isFirefoxOrigin = (origin: string): boolean => MOZ_ORIGIN.test(origin);
