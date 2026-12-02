/** Pasted HTML (T15): links and images, and wikilinks, embeds and attachment chips (T16, T13). */
import { SAFE_LINK_SCHEMES } from '@penmoss/core/safe-href';
import { ATTACHMENT_PATH, type Context, RASTER_DATA_URL, type Scope, type Style } from './context';
import { wrapMarks } from './slice';
import { markChanges, styleOf } from './styles';

/** A link address worth keeping: web, mail, or a Penmoss attachment; anything else is dropped. */
export function safeHref(raw: string | null): string | null {
  const value = (raw ?? '').trim();
  if (!value) return null;
  if (ATTACHMENT_PATH.test(value)) return value;
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return null; // Relative addresses mean nothing in a note.
  }
  if (!SAFE_LINK_SCHEMES.has(url.protocol.slice(0, -1))) {
    return null;
  }
  // Google Docs routes every link through a redirect: keep the destination.
  if (/^(www\.)?google\.com$/.test(url.hostname) && url.pathname === '/url') {
    const target = safeHref(url.searchParams.get('q'));
    if (target) return target;
  }
  // Whitespace inside the address (the URL parser drops tabs and newlines): use the parsed form.
  return /\s/.test(value) ? url.href : value;
}

export function link(element: Element, to: Element, ctx: Context, scope: Scope): void {
  const rawHref = element.getAttribute('href') ?? '';
  const href = scope.inLink ? null : safeHref(rawHref);
  if (rawHref.startsWith('#') && /^[#¶§🔗\s]*$/u.test(element.textContent ?? '')) return;
  const changes = markChanges(element, styleOf(element, ctx));
  if (!href) {
    const wrapped = wrapMarks(to, changes, scope, ctx);
    ctx.walk.children(element, wrapped.target, ctx, wrapped.scope);
    return;
  }
  const anchor = ctx.out.createElement('a');
  anchor.setAttribute('href', href);
  const title = element.getAttribute('title');
  if (title) anchor.setAttribute('title', title);
  to.append(anchor);
  // Links are blue and underlined everywhere; only bold, italic, strike and code carry over.
  const wrapped = wrapMarks(anchor, changes, { ...scope, inLink: true }, ctx);
  ctx.walk.children(element, wrapped.target, ctx, wrapped.scope);
}

// Wikilinks, embeds and attachment chips (T16, T13).
//
// Copied between notes as their own elements (see each node's `renderHTML`), so a
// paste keeps the note they point at. Any page can write these attributes, so each
// value is checked: a note id is a ULID, text is short and on one line, and a file
// is a content-addressed attachment path. They name the user's own notes and
// files; nothing here is fetched by the paste.

const NOTE_ID = /^[0-7][0-9A-HJKMNP-TV-Z]{25}$/;
const MAX_REFERENCE_TEXT = 500;

function referenceText(raw: string | null): string | null {
  if (raw === null || raw.length === 0 || raw.length > MAX_REFERENCE_TEXT) return null;
  // eslint-disable-next-line no-control-regex
  return /[\u0000-\u001f\u007f]/.test(raw) ? null : raw;
}

/** A wikilink (`a`) or embed (`div`) with checked attributes; false when its target is unusable. */
export function reference(element: Element, tag: 'a' | 'div', to: Element, ctx: Context): boolean {
  const target = referenceText(element.getAttribute('data-target'));
  if (target === null) return false;
  const out = ctx.out.createElement(tag);
  out.setAttribute(tag === 'a' ? 'data-wikilink' : 'data-embed', '');
  const noteId = element.getAttribute('data-note-id');
  if (noteId && NOTE_ID.test(noteId)) out.setAttribute('data-note-id', noteId);
  out.setAttribute('data-target', target);
  const heading = referenceText(element.getAttribute('data-heading'));
  if (heading !== null) out.setAttribute('data-heading', heading);
  const alias = tag === 'a' ? referenceText(element.getAttribute('data-alias')) : null;
  if (alias !== null) out.setAttribute('data-alias', alias);
  // The label as text, for anything that reads the HTML without these rules.
  out.textContent = (element.textContent ?? '').slice(0, MAX_REFERENCE_TEXT);
  to.append(out);
  return true;
}

/** An attachment chip whose path is a stored file; false (a plain link or text) otherwise. */
export function attachment(element: Element, to: Element, ctx: Context): boolean {
  const href = element.getAttribute('data-href') ?? element.getAttribute('href') ?? '';
  if (!ATTACHMENT_PATH.test(href)) return false;
  const out = ctx.out.createElement('a');
  out.setAttribute('data-attachment', '');
  out.setAttribute('data-href', href);
  const name = referenceText(element.getAttribute('data-name'));
  if (name !== null) out.setAttribute('data-name', name);
  out.setAttribute('href', href);
  out.textContent = name ?? (element.textContent ?? '').slice(0, MAX_REFERENCE_TEXT);
  to.append(out);
  return true;
}

function dimension(element: Element, name: 'width' | 'height', style: Style): number | null {
  const raw = element.getAttribute(name) ?? style.get(name) ?? '';
  const value = Number.parseFloat(raw);
  return Number.isFinite(value) && value > 0 ? value : null;
}

export function image(element: Element, to: Element, ctx: Context, scope: Scope): void {
  // Google Docs draws its checklist boxes as pictures; the list item carries the state.
  if (element.getAttribute('aria-roledescription') === 'checkbox') return;
  const style = styleOf(element, ctx);
  const width = dimension(element, 'width', style);
  const height = dimension(element, 'height', style);
  // Tracking pixels and spacers.
  if ((width !== null && width <= 2) || (height !== null && height <= 2)) return;
  const alt = (element.getAttribute('alt') ?? '').trim();
  const altText = () => {
    if (alt) to.append(ctx.out.createTextNode(alt));
  };
  // Slack, GitHub and others draw emoji as pictures with the character as alt text.
  if (
    element.hasAttribute('data-stringify-emoji') ||
    element.getAttribute('data-stringify-type') === 'emoji' ||
    /\bemoji\b/i.test(element.getAttribute('class') ?? '')
  ) {
    altText();
    return;
  }
  const src = (element.getAttribute('src') ?? '').trim();
  const keep = (value: string) => {
    const img = ctx.out.createElement('img');
    img.setAttribute('src', value);
    if (alt) img.setAttribute('alt', alt);
    const title = element.getAttribute('title');
    if (title) img.setAttribute('title', title);
    const attrWidth = Number.parseInt(element.getAttribute('width') ?? '', 10);
    if (attrWidth > 0) img.setAttribute('width', String(attrWidth));
    const attrHeight = Number.parseInt(element.getAttribute('height') ?? '', 10);
    if (attrHeight > 0) img.setAttribute('height', String(attrHeight));
    to.append(img);
  };
  if (ATTACHMENT_PATH.test(src)) {
    keep(src);
    return;
  }
  if (RASTER_DATA_URL.test(src) || /^blob:/i.test(src)) {
    if (ctx.options.localImages === 'keep' && !scope.inLink) {
      keep(src);
      if (!ctx.localImages.includes(src)) ctx.localImages.push(src);
    } else if (scope.inLink) {
      altText();
    }
    return;
  }
  const href = /^https?:/i.test(src) ? safeHref(src) : null;
  // Pictures the browser cannot reach (Word's file: and Outlook's cid: sources) are left out.
  if (!href) return;
  // A web clip keeps every picture, a linked one too (an article's pictures often link to
  // their full size): the parse rules lift it out of the link.
  if (ctx.options.remoteImages === 'keep') {
    keep(href);
    if (!ctx.remoteImages.includes(href)) ctx.remoteImages.push(href);
    return;
  }
  if (scope.inLink) {
    altText();
    return;
  }
  // Remote pictures are not fetched into notes (they would load from a third party
  // on every open, and the app cannot read them): they become links to the picture,
  // Penmoss's own copies included (A52).
  const anchor = ctx.out.createElement('a');
  anchor.setAttribute('href', href);
  anchor.textContent = alt || 'Image';
  to.append(anchor);
}
