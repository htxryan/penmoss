/**
 * Paths inside a frame's files (PEN-296 T3, P3): what a relative reference in one file names in
 * the others. Everything a frame loads is one of its own files, by its path from the item's top
 * (`index.html`, `assets/app.js`); anything with a scheme or a host is left to the CSP.
 */

/** A reference that names one of the frame's own files, rather than a URL elsewhere. */
export function isLocalRef(ref: string): boolean {
  const trimmed = ref.trim();
  if (trimmed === '' || trimmed.startsWith('#')) return false;
  if (trimmed.startsWith('//')) return false;
  // A scheme (`https:`, `data:`, `blob:`, `mailto:`, `javascript:`) is never a file here.
  return !/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(trimmed);
}

/** The directory part of a path, with its trailing slash: `a/b/c.js` → `a/b/`. */
export function dirOf(path: string): string {
  const cut = path.lastIndexOf('/');
  return cut < 0 ? '' : path.slice(0, cut + 1);
}

/**
 * The file `ref` names from the file at `from`, and what follows it (`?v=2`, `#top`), or null
 * when it isn't a file of the frame's (a URL elsewhere, or one climbing above the top).
 */
export function resolveRef(from: string, ref: string): { path: string; suffix: string } | null {
  if (!isLocalRef(ref)) return null;
  const trimmed = ref.trim();
  const cut = trimmed.search(/[?#]/);
  const bare = cut < 0 ? trimmed : trimmed.slice(0, cut);
  const suffix = cut < 0 ? '' : trimmed.slice(cut);
  if (bare === '') return null;
  let decoded: string;
  try {
    decoded = decodeURIComponent(bare);
  } catch {
    decoded = bare;
  }
  const start = decoded.startsWith('/') ? decoded.slice(1) : dirOf(from) + decoded;
  const parts: string[] = [];
  for (const part of start.split('/')) {
    if (part === '' || part === '.') continue;
    if (part === '..') {
      if (parts.length === 0) return null;
      parts.pop();
      continue;
    }
    parts.push(part);
  }
  if (parts.length === 0) return null;
  return { path: parts.join('/'), suffix };
}

const TYPES: Readonly<Record<string, string>> = {
  html: 'text/html',
  htm: 'text/html',
  css: 'text/css',
  js: 'text/javascript',
  mjs: 'text/javascript',
  json: 'application/json',
  map: 'application/json',
  svg: 'image/svg+xml',
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  avif: 'image/avif',
  ico: 'image/x-icon',
  woff: 'font/woff',
  woff2: 'font/woff2',
  ttf: 'font/ttf',
  otf: 'font/otf',
  wasm: 'application/wasm',
  txt: 'text/plain',
  md: 'text/markdown',
  csv: 'text/csv',
  xml: 'application/xml',
  mp3: 'audio/mpeg',
  mp4: 'video/mp4',
  webm: 'video/webm',
  ogg: 'audio/ogg',
  wav: 'audio/wav',
  pdf: 'application/pdf',
};

/** The type a file is served as, by its extension. */
export function typeOf(path: string): string {
  const ext = path.slice(path.lastIndexOf('.') + 1).toLowerCase();
  return TYPES[ext] ?? 'application/octet-stream';
}
