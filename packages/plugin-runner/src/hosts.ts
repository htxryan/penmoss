/** The hosts a plug-in or a page may name for its frames (PEN-296), with nothing of Web Crypto. */

const HOST = /^(\*\.)?(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}(:\d{1,5})?$/;

/**
 * Names a frame never reaches, nor anything under them (A1820): special-use and local names, and
 * Penmoss's own (the runner's `penmoss-frame.invalid`, Android's asset host).
 */
const NEVER = [
  'localhost',
  'invalid',
  'local',
  'internal',
  'arpa',
  'home',
  'lan',
  'androidplatform.net',
];

/** Shared hosting, where `*.` would be anyone's site: a wildcard may not cover one whole. */
const SHARED = new Set([
  'workers.dev',
  'pages.dev',
  'github.io',
  'githubusercontent.com',
  'vercel.app',
  'netlify.app',
  'herokuapp.com',
  'appspot.com',
  'web.app',
  'firebaseapp.com',
  'azurewebsites.net',
  'cloudfront.net',
  'amazonaws.com',
  'blogspot.com',
  'glitch.me',
  'fly.dev',
  'onrender.com',
  'ngrok.io',
  'ngrok-free.app',
  'trycloudflare.com',
]);

/** A country's own second level (`co.uk`, `com.au`), which `*.` would cover whole. */
const COUNTRY_SECOND = /^(?:co|com|net|org|gov|edu|ac|or|ne|go|gob|nic|ltd|plc|sch|mil)\.[a-z]{2}$/;

/**
 * A host a manifest or page.json may name: a domain (or `*.` one) with an optional port, never a
 * local or special-use name, and never a wildcard over a whole public suffix.
 */
export function validNetworkHost(host: string): boolean {
  if (host.length > 253 || !HOST.test(host)) return false;
  const wildcard = host.startsWith('*.');
  const name = host.replace(/^\*\./, '').replace(/:\d+$/, '');
  if (NEVER.some((never) => name === never || name.endsWith(`.${never}`))) return false;
  if (wildcard && (SHARED.has(name) || COUNTRY_SECOND.test(name))) return false;
  return true;
}
