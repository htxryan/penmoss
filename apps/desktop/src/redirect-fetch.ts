/**
 * A GET whose redirect is answered, not followed, with its address (Install from GitHub, PEN-296
 * T9, A1877). `net.fetch` gives a manual redirect no address (an opaque redirect, as a browser's
 * fetch does), so the archive GitHub's API redirects to could never be fetched without the token;
 * `net.request` names it. Anything else is answered as `fetch` would, its body as a stream.
 */
import { net } from 'electron';
import type { BrowseFetch } from '@penmoss/git-notebook/github-browse';

type Answer = Awaited<ReturnType<BrowseFetch>>;

const headersOf = (raw: Record<string, string | string[]>) => ({
  get(name: string): string | null {
    const value = raw[name.toLowerCase()];
    return value === undefined ? null : Array.isArray(value) ? value.join(', ') : value;
  },
});

export const redirectFetch: BrowseFetch = (url, init) =>
  new Promise<Answer>((resolve, reject) => {
    const request = net.request({
      url,
      method: init.method,
      redirect: 'manual',
      credentials: 'omit',
      useSessionCookies: false,
      cache: 'no-store',
    });
    for (const [name, value] of Object.entries(init.headers)) {
      if (name.toLowerCase() !== 'content-length') request.setHeader(name, value);
    }
    let settled = false;
    const settle = (finish: () => void) => {
      if (settled) return;
      settled = true;
      finish();
    };
    request.on('redirect', (status, _method, location, headers) => {
      settle(() =>
        resolve({
          status,
          headers: headersOf({ ...headers, location }),
          json: () => Promise.reject(new Error('a redirect has no body')),
        }),
      );
      request.abort();
    });
    request.on('response', (response) => {
      const body = new ReadableStream<Uint8Array>({
        start(controller) {
          response.on('data', (chunk: Buffer) => controller.enqueue(new Uint8Array(chunk)));
          response.on('end', () => controller.close());
          response.on('error', (error: Error) => controller.error(error));
        },
        cancel() {
          request.abort();
        },
      });
      const whole = async () => new Uint8Array(await new Response(body).arrayBuffer());
      settle(() =>
        resolve({
          status: response.statusCode,
          headers: headersOf(response.headers),
          body,
          arrayBuffer: async () => (await whole()).buffer,
          json: async () => JSON.parse(new TextDecoder().decode(await whole())) as unknown,
        }),
      );
    });
    request.on('error', (error) => settle(() => reject(error)));
    request.end();
  });
