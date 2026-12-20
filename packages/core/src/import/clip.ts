/**
 * Web clips (PEN-213): the limits every host fetches a page within, why a page couldn't be
 * saved, and finding the link in a capture. The Mac app's main process, the relay and Android
 * all fetch to these numbers; Android reads them, and the reasons' words, from
 * `apps/android/contract/clip-v1.json`, written from here by core's tests.
 */

export const CLIP_LIMITS = {
  /** HTML read from a page, in bytes. */
  pageBytes: 5 * 1024 * 1024,
  pageMs: 20_000,
  pictureMs: 15_000,
  screenshotMs: 30_000,
  redirects: 5,
  /** Pictures kept from one page. */
  pictures: 30,
  /** The widest picture asked for from a `srcset`. */
  pictureWidth: 2000,
  /** The screenshot's width in CSS pixels on the Mac and at the relay. */
  screenshotWidth: 1280,
  /** The tallest screenshot, in device pixels; a longer page is cut there. */
  screenshotHeight: 16_384,
  /** Longest address taken. */
  address: 4096,
} as const;

/** Why a page couldn't be saved: a code for analytics, and words for the person. */
export const CLIP_REASONS = {
  scheme: 'only http and https links can be saved',
  address: 'the link points at a private network address',
  network: 'the site couldn’t be reached',
  offline: 'you’re offline',
  timeout: 'the site took too long to answer',
  status: 'the site answered {status}',
  redirects: 'the site redirected too many times',
  type: 'the link isn’t a web page',
  size: 'the page is larger than 5 MB',
  screenshot: 'the screenshot couldn’t be taken',
  busy: 'too many pages were saved this hour',
} as const;

export type ClipReason = keyof typeof CLIP_REASONS;

/** A page that couldn't be fetched, with its reason (and the site's status for `status`). */
export class ClipError extends Error {
  constructor(
    readonly reason: ClipReason,
    readonly status?: number,
  ) {
    super(clipReasonText(reason, status));
    this.name = 'ClipError';
  }
}

/** The reason's words, `the site answered 404` for a status. */
function clipReasonText(reason: ClipReason, status?: number): string {
  return CLIP_REASONS[reason].replace('{status}', String(status ?? ''));
}

/** `Couldn’t save the page: the site answered 404.` */
export function clipProblem(reason: ClipReason, status?: number): string {
  return `Couldn’t save the page: ${clipReasonText(reason, status)}.`;
}

/** Whether `value` is one of the reasons (from IPC, the relay or Kotlin). */
export function isClipReason(value: unknown): value is ClipReason {
  return typeof value === 'string' && Object.hasOwn(CLIP_REASONS, value);
}

/**
 * The first web address in a capture, as Android's share sheet reads one (`ShareIntents`):
 * `http` or `https`, up to a space, `<`, `>` or `"`, without trailing punctuation.
 */
export function linkIn(text: string): string | null {
  const found = /https?:\/\/[^\s<>"]+/i.exec(text)?.[0];
  if (!found) return null;
  let trimmed = found;
  for (;;) {
    const last = trimmed.at(-1) ?? '';
    const opens = trimmed.split('(').length - 1;
    const closes = trimmed.split(')').length - 1;
    // A `)` that closes a `(` in the address stays (Wikipedia's `Foo_(bar)`).
    if ((last && ".,;:!?'’”".includes(last)) || (last === ')' && closes > opens)) {
      trimmed = trimmed.slice(0, -1);
    } else {
      break;
    }
  }
  try {
    const url = new URL(trimmed);
    return url.hostname ? trimmed : null;
  } catch {
    return null;
  }
}

/**
 * A fetched page's bytes as text, in its own encoding: the `charset` its `Content-Type` names,
 * else a byte-order mark, else a `<meta charset>` in its first 1024 bytes, else UTF-8.
 */
export function decodePage(bytes: Uint8Array, contentType: string | null): string {
  const label = charsetIn(contentType ?? '') ?? bomCharset(bytes) ?? metaCharset(bytes) ?? 'utf-8';
  try {
    return new TextDecoder(label).decode(bytes);
  } catch {
    return new TextDecoder('utf-8').decode(bytes);
  }
}

/** Whether a `Content-Type` is a web page Penmoss can read. */
export function isPageType(contentType: string | null): boolean {
  const type = (contentType ?? '').split(';')[0]!.trim().toLowerCase();
  return type === '' || type === 'text/html' || type === 'application/xhtml+xml';
}

function charsetIn(text: string): string | null {
  return /charset\s*=\s*["']?([\w.:-]+)/i.exec(text)?.[1] ?? null;
}

function bomCharset(bytes: Uint8Array): string | null {
  if (bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) return 'utf-8';
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return 'utf-16be';
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return 'utf-16le';
  return null;
}

function metaCharset(bytes: Uint8Array): string | null {
  const head = new TextDecoder('latin1').decode(bytes.subarray(0, 1024));
  const meta = /<meta[^>]+charset\s*=\s*["']?([\w.:-]+)/i.exec(head);
  return meta?.[1] ?? null;
}

/** A host's refusal: why, and the site's status for `status`. */
export interface ClipRefusal {
  readonly ok: false;
  readonly reason: ClipReason;
  readonly status?: number;
}

/** A page fetched by the host: where it ended up, its type and its bytes. */
export type ClipPageAnswer =
  | {
      readonly ok: true;
      readonly url: string;
      readonly contentType: string | null;
      readonly bytes: Uint8Array;
    }
  | ClipRefusal;

/** A picture fetched by the host. */
export type ClipPictureAnswer = { readonly ok: true; readonly bytes: Uint8Array } | ClipRefusal;

/** A page drawn by the host in a hidden web view: its HTML after scripts ran, and a screenshot. */
export type ClipRenderAnswer =
  | {
      readonly ok: true;
      readonly url: string;
      readonly html: string | null;
      readonly shot: { readonly bytes: Uint8Array; readonly cut: boolean } | null;
    }
  | ClipRefusal;

/** What a host offers a web clip: the Mac app's main process, or the relay. */
export interface ClipHost {
  readonly page: (url: string) => Promise<ClipPageAnswer>;
  readonly picture: (url: string) => Promise<ClipPictureAnswer>;
  /** Absent where the host has no web view (a relay without Browser Rendering). */
  readonly render?: (
    url: string,
    want: { readonly html: boolean; readonly screenshot: boolean },
  ) => Promise<ClipRenderAnswer>;
}
