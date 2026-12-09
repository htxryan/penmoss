/**
 * Plug-in frames in the browser app (PEN-296 T3, P3): the runner at `/app/frame`, under the CSP
 * of its signed grant, and `POST /app/frame-grant`, which signs a grant for this relay's own
 * page. The key is the relay's, made once and kept in its KV, so a grant another relay signed
 * never verifies here. The runner holds nothing of the owner's: it is served signed out, since a
 * sandboxed frame sends no cookies.
 */
import { frameKey, signRequest } from '@penmoss/plugin-runner/grant';
import { serveRunner } from '@penmoss/plugin-runner/serve';

const KEY_NAME = 'frame-key';
export const FRAME_PATH = '/app/frame';
export const GRANT_PATH = '/app/frame-grant';

let cached: { raw: string; key: Promise<CryptoKey> } | null = null;

/** The relay's frame key, made the first time a frame needs one. */
async function relayFrameKey(kv: KVNamespace): Promise<CryptoKey> {
  let raw = await kv.get(KEY_NAME);
  if (!raw) {
    const made = crypto.getRandomValues(new Uint8Array(32));
    raw = btoa(String.fromCharCode(...made));
    await kv.put(KEY_NAME, raw);
    // Two first frames at once may each make one: the key the KV keeps is the key.
    raw = (await kv.get(KEY_NAME)) ?? raw;
  }
  if (cached?.raw !== raw) {
    const bytes = Uint8Array.from(atob(raw), (char) => char.charCodeAt(0));
    cached = { raw, key: frameKey(bytes) };
  }
  return cached.key;
}

/** `/app/frame`: the runner, for whoever holds a URL this relay signed. */
export async function frameRoute(request: Request, kv: KVNamespace): Promise<Response> {
  return serveRunner(request, await relayFrameKey(kv));
}

/** `POST /app/frame-grant` from the owner's page: the runner URL and token for a grant. */
export async function frameGrant(request: Request, url: URL, kv: KVNamespace): Promise<Response> {
  const asked = await request.json<unknown>().catch(() => null);
  // A shipped plug-in's files load only from this relay's own app (P11).
  const assets = (asked as { assets?: unknown } | null)?.assets;
  const own = `${url.origin}/app/plugins/`;
  const fromHere = assets === undefined || (typeof assets === 'string' && assets.startsWith(own));
  const signed = fromHere ? await signRequest(await relayFrameKey(kv), asked) : null;
  const headers = { 'content-type': 'application/json', 'cache-control': 'no-store' };
  if (!signed) {
    return new Response(
      JSON.stringify({ error: { code: 'invalid_request', message: 'That frame can’t be made.' } }),
      { status: 400, headers },
    );
  }
  return new Response(
    JSON.stringify({ url: `${url.origin}${FRAME_PATH}?${signed.query}`, token: signed.token }),
    { status: 200, headers },
  );
}
