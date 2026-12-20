/**
 * The page's Content Security Policy (T59, A1038): the Mac app's `app://` protocol serves the
 * page under it (apps/desktop/src/protocol.ts), and so does `vite preview` of a production
 * build, which the e2e suite runs. There is no API host any more (D49): git runs in the Mac app's main
 * process and the page reaches it over IPC, so `connect-src` is this origin and the page's own
 * blob: pictures only.
 *
 * Lazily loaded editor chunks (highlight.js grammars, KaTeX, Mermaid) and KaTeX's fonts are
 * files on this origin ('self'). KaTeX and Mermaid style their output with style attributes and
 * <style> elements, which `style-src 'unsafe-inline'` allows; neither needs `unsafe-eval` (T12,
 * checked by test/e2e/blocks.spec.ts).
 *
 * `frame-src` adds `blob:` to 'self' for one use: previewing an attached PDF (T13, A64) in the
 * browser's viewer, from an object URL the app made itself. A blob URL can only be minted by
 * script already running here, so this lets no new origin or content in. It also names the
 * origin of the platform's plugin runner (PEN-296 T3) when that isn't this one: the Mac's
 * `penmoss-frame://runner`. Each runner frame is sandboxed and runs under its own CSP.
 */
export function contentSecurityPolicy(runnerOrigin?: string): string {
  return [
    "default-src 'self'",
    "script-src 'self'",
    "style-src 'self' 'unsafe-inline'",
    // A note's pictures: its own (blob:, data:) and those it links on the web.
    "img-src 'self' data: blob: https:",
    "font-src 'self' data:",
    // blob: lets a paste read this origin's blob: pictures as they are (T15, A52).
    "connect-src 'self' blob:",
    "worker-src 'self'",
    // Attached PDFs preview in an iframe of an object URL the app made (T13; see above).
    `frame-src 'self' blob:${runnerOrigin ? ` ${runnerOrigin}` : ''}`,
    "frame-ancestors 'none'",
    "base-uri 'none'",
    "form-action 'self'",
  ].join('; ');
}

/**
 * Manifest V3 `content_security_policy.extension_pages` (PEN-254, A1900).
 *
 * MV3 requires `script-src` and `object-src` to stay `'self'` (no remote scripts, no inline
 * scripts, no eval). Styles allow `'unsafe-inline'` for KaTeX/Mermaid; images allow `https:` for
 * remote links inside notes; `connect-src` allows `https:` so the relay backend (T2) can reach
 * whichever relay origin the owner configures.
 */
export function extensionContentSecurityPolicy(): string {
  return [
    "default-src 'self'",
    "script-src 'self'",
    "object-src 'self'",
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob: https:",
    "font-src 'self' data:",
    "connect-src 'self' blob: https: http://127.0.0.1:* http://localhost:*",
    "worker-src 'self'",
    "frame-src 'self' blob:",
    "base-uri 'none'",
    "form-action 'self'",
  ].join('; ');
}
