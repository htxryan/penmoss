/**
 * A request as Chromium's network stack takes it (`net.fetch`): it refuses a `Content-Length`
 * set by hand and sets it itself from the body, so the header core sends for the attachment
 * upload (A1011) is left to it.
 */
export function chromiumInit(init: RequestInit | undefined): RequestInit | undefined {
  if (!init?.headers) return init;
  const headers = new Headers(init.headers);
  headers.delete('content-length');
  return { ...init, headers };
}
