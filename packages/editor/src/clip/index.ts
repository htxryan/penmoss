/**
 * Web clips (PEN-213): a fetched page read into a note. `readPage` finds the article (Mozilla's
 * Readability) and cleans it the way a paste is cleaned; the caller fetches and stores the
 * pictures it names; `pageMarkdown` writes the article as Markdown with the stored pictures;
 * `clipNote` puts the note together: the link first, then who wrote it, the person's own words,
 * the page's text and the screenshot.
 *
 * It needs a `DOMParser` and nothing else of a browser, so the Mac app's page, the browser app
 * and Android's engine WebView run the same code. Fetching is the host's (the page's CSP allows
 * none): Electron's main process, the relay, or Kotlin.
 */
import { Readability } from '@mozilla/readability';
import { CLIP_LIMITS } from '@penmoss/core/clip';
import { DOMParser as PMDOMParser } from '@tiptap/pm/model';
import { sliceToMarkdown, type Codec } from '../clipboard/markdown';
import { sanitizeClipboardHTML } from '../clipboard/sanitize';
import { editorSchema } from '../schema';

/** A page as read: its article cleaned, and the pictures it shows, ready to fetch. */
export interface ReadPage {
  /** The page's address (after redirects). */
  readonly url: string;
  readonly title: string | null;
  readonly byline: string | null;
  readonly site: string | null;
  /** The day it was published, `2026-12-01`, when the page says. */
  readonly published: string | null;
  /** The article in the editor's dialect, or null when the page has no readable text. */
  readonly html: string | null;
  /** The article's pictures, absolute `http(s)` addresses, in order, at most `CLIP_LIMITS.pictures`. */
  readonly pictures: readonly string[];
}

/** What a page's text adds to a clip, once its pictures are stored. */
interface ClippedPage {
  readonly title: string | null;
  readonly byline: string | null;
  readonly site: string | null;
  readonly published: string | null;
  /** The article as Markdown; empty when the page had no readable text. */
  readonly markdown: string;
}

/** Reads `html`, fetched from `url`, into its article. */
export function readPage(html: string, url: string, parser: DOMParser): ReadPage {
  const doc = parser.parseFromString(html, 'text/html');
  const base = absolute(doc.querySelector('base[href]')?.getAttribute('href') ?? '', url) ?? url;
  const meta = (selector: string) =>
    doc.querySelector(selector)?.getAttribute('content')?.trim() || null;
  const fallbackTitle =
    meta('meta[property="og:title"]') ?? (doc.querySelector('title')?.textContent?.trim() || null);
  const fallbackSite = meta('meta[property="og:site_name"]');
  const fallbackDate =
    meta('meta[property="article:published_time"]') ?? meta('meta[name="date"]') ?? null;
  absolutise(doc, base);
  choosePictures(doc, base);
  const article = parseArticle(doc);
  const title = clean(article?.title) ?? fallbackTitle;
  let cleanHtml: string | null = null;
  let pictures: string[] = [];
  if (article?.content && clean(article.textContent)) {
    const sanitized = sanitizeClipboardHTML(article.content, parser, {
      localImages: 'drop',
      remoteImages: 'keep',
    });
    const out = parser.parseFromString(`<body>${sanitized.html}</body>`, 'text/html');
    tidyHeadings(out, title);
    dropByline(out, clean(article.byline));
    pictures = limitPictures(out);
    cleanHtml = out.body.innerHTML.trim() || null;
  }
  return {
    url,
    title,
    byline: clean(article?.byline),
    site: clean(article?.siteName) ?? fallbackSite,
    published: day(article?.publishedTime ?? fallbackDate),
    html: cleanHtml,
    pictures,
  };
}

/**
 * The article as Markdown: each picture stored (`stored` maps its address to its
 * `attachments/…` path) points at its file; one not stored is its alt text.
 */
export function pageMarkdown(
  page: ReadPage,
  stored: ReadonlyMap<string, string>,
  parser: DOMParser,
  codec: Codec,
): string {
  if (!page.html) return '';
  const out = parser.parseFromString(`<body>${page.html}</body>`, 'text/html');
  for (const img of [...out.querySelectorAll('img')]) {
    const path = stored.get(img.getAttribute('src') ?? '');
    if (path) {
      img.setAttribute('src', path);
      continue;
    }
    const alt = img.getAttribute('alt')?.trim();
    if (alt) img.replaceWith(out.createTextNode(alt));
    else img.remove();
  }
  const slice = PMDOMParser.fromSchema(editorSchema()).parseSlice(out.body);
  return sliceToMarkdown(slice, codec).trim();
}

/** What makes a clip's note. */
export interface ClipInput {
  /** The link as captured. */
  readonly url: string;
  /** The page's address after redirects: the `source` property. Defaults to `url`. */
  readonly finalUrl?: string;
  /** The whole capture, the link included. */
  readonly text: string;
  /** The page's text, when Save Page Text was on and it was read. */
  readonly page: ClippedPage | null;
  /** The screenshot, when Save Screenshot was on and it was taken. */
  readonly screenshot?: { readonly path: string; readonly cut: boolean } | null;
}

/** A clip's note: its title, its Markdown body, and its `source` property. */
export interface ClipNote {
  readonly title: string;
  readonly body: string;
  readonly source: string;
}

/** Puts a clip's note together (the plan's The Note It Makes). */
export function clipNote(input: ClipInput): ClipNote {
  const page = input.page;
  const title = page?.title ?? hostAndPath(input.finalUrl ?? input.url);
  const parts: string[] = [`<${input.url}>`];
  const credit = [page?.byline, page?.site, page?.published ? longDay(page.published) : null]
    .filter((part): part is string => Boolean(part))
    .map(escapeMarkdown);
  if (credit.length > 0) parts.push(`*${credit.join(' · ')}*`);
  const words = ownWords(input.text, input.url, page?.title ?? null);
  if (words) parts.push(words);
  if (page) parts.push(page.markdown || 'No readable text on this page.');
  if (input.screenshot) {
    parts.push('## Screenshot');
    parts.push(`![Screenshot of ${escapeMarkdown(title)}](${input.screenshot.path})`);
    if (input.screenshot.cut) {
      parts.push(
        `The screenshot stops at ${CLIP_LIMITS.screenshotHeight.toLocaleString('en-GB')} pixels; the page is longer.`,
      );
    }
  }
  return { title, body: parts.join('\n\n'), source: input.finalUrl ?? input.url };
}

/** A clip as a host gathered it: the page read (or none), the pictures it stored, the screenshot. */
export interface Gathered {
  readonly url: string;
  readonly finalUrl: string;
  readonly text: string;
  readonly read: ReadPage | null;
  /** Each picture stored: its address → its `attachments/…` path. */
  readonly stored: ReadonlyMap<string, string>;
  readonly screenshot: { readonly path: string; readonly cut: boolean } | null;
}

/** The note a gathered clip makes: every client composes it here, alike. */
export function composeClip(gathered: Gathered, parser: DOMParser, codec: Codec): ClipNote {
  const read = gathered.read;
  const page = read
    ? {
        title: read.title,
        byline: read.byline,
        site: read.site,
        published: read.published,
        markdown: pageMarkdown(read, gathered.stored, parser, codec),
      }
    : null;
  return clipNote({
    url: gathered.url,
    finalUrl: gathered.finalUrl,
    text: gathered.text,
    page,
    screenshot: gathered.screenshot,
  });
}

/**
 * The capture without its link, and without a first line that is the page's title (Chrome on
 * Android shares the title, then the address).
 */
export function ownWords(text: string, url: string, title: string | null): string {
  // Android's share sheet writes a shared link as an autolink, `<https://…>`.
  const bare = text.replace(/\r\n?/g, '\n').replace(`<${url}>`, '').replace(url, '');
  const lines = bare.split('\n');
  const first = lines.findIndex((line) => line.trim() !== '');
  if (first >= 0 && title && same(lines[first]!, title)) lines.splice(first, 1);
  return lines
    .join('\n')
    .replace(/[ \t]+$/gm, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function same(a: string, b: string): boolean {
  const norm = (s: string) => s.trim().replace(/\s+/g, ' ').toLowerCase();
  return norm(a) === norm(b);
}

/** `example.com/articles/trees`: a title for a page that gave none. */
export function hostAndPath(url: string): string {
  try {
    const parsed = new URL(url);
    const path = decodeURI(parsed.pathname).replace(/\/+$/, '');
    return `${parsed.hostname.replace(/^www\./, '')}${path}`;
  } catch {
    return url;
  }
}

/** Readability's article, or null when it finds none (or the page is too odd to read). */
function parseArticle(doc: Document): ReturnType<Readability<string>['parse']> {
  try {
    return new Readability(doc, { keepClasses: false }).parse();
  } catch {
    return null;
  }
}

function clean(value: string | null | undefined): string | null {
  const text = value?.replace(/\s+/g, ' ').trim();
  return text ? text : null;
}

function absolute(value: string, base: string): string | null {
  const trimmed = value.trim();
  if (!trimmed) return null;
  try {
    const url = new URL(trimmed, base);
    return url.protocol === 'https:' || url.protocol === 'http:' ? url.href : null;
  } catch {
    return null;
  }
}

/** Links point at absolute addresses (a clip has no page to be relative to). */
function absolutise(doc: Document, base: string): void {
  for (const a of [...doc.querySelectorAll('a[href]')]) {
    const href = a.getAttribute('href') ?? '';
    if (href.startsWith('#')) {
      a.removeAttribute('href');
      continue;
    }
    const url = absolute(href, base);
    if (url) a.setAttribute('href', url);
    else if (!/^mailto:/i.test(href)) a.removeAttribute('href');
  }
}

const LAZY_SOURCES = ['data-src', 'data-lazy-src', 'data-original', 'data-url'];
const LAZY_SETS = ['data-srcset', 'data-lazy-srcset'];

/**
 * Each picture gets one absolute `src`: a lazy-loaded one's real source, and from a `srcset`
 * (or a `<picture>`'s sources) the widest up to `CLIP_LIMITS.pictureWidth`.
 */
function choosePictures(doc: Document, base: string): void {
  for (const img of [...doc.querySelectorAll('img')]) {
    const sets: string[] = [];
    const picture = img.parentElement?.tagName === 'PICTURE' ? img.parentElement : null;
    if (picture) {
      for (const source of [...picture.querySelectorAll('source')]) {
        const type = source.getAttribute('type') ?? '';
        if (type && !/^image\/(jpeg|png|webp|gif)$/i.test(type)) continue;
        for (const name of ['srcset', ...LAZY_SETS]) {
          const value = source.getAttribute(name);
          if (value) sets.push(value);
        }
      }
    }
    for (const name of [...LAZY_SETS, 'srcset']) {
      const value = img.getAttribute(name);
      if (value) sets.push(value);
    }
    const src = img.getAttribute('src') ?? '';
    const lazy = LAZY_SOURCES.map((name) => img.getAttribute(name)).find(Boolean) ?? null;
    const placeholder = !src || /^data:/i.test(src);
    const chosen =
      widest(sets.flatMap((set) => candidates(set, base))) ??
      absolute(placeholder && lazy ? lazy : src, base) ??
      (lazy ? absolute(lazy, base) : null);
    for (const name of ['srcset', 'sizes', ...LAZY_SETS, ...LAZY_SOURCES])
      img.removeAttribute(name);
    if (chosen) img.setAttribute('src', chosen);
    else img.remove();
  }
  for (const source of [...doc.querySelectorAll('picture source')]) source.remove();
}

interface Candidate {
  readonly url: string;
  readonly width: number;
}

function candidates(set: string, base: string): Candidate[] {
  const out: Candidate[] = [];
  for (const part of set.split(/,\s+/)) {
    const [address = '', descriptor = ''] = part.trim().split(/\s+/);
    const url = absolute(address, base);
    if (!url) continue;
    const w = /^(\d+)w$/i.exec(descriptor);
    const x = /^(\d+(?:\.\d+)?)x$/i.exec(descriptor);
    out.push({ url, width: w ? Number(w[1]) : x ? Number(x[1]) * 1000 : 1000 });
  }
  return out;
}

function widest(all: readonly Candidate[]): string | null {
  if (all.length === 0) return null;
  const fits = all.filter((one) => one.width <= CLIP_LIMITS.pictureWidth);
  const pick =
    fits.length > 0
      ? fits.reduce((a, b) => (b.width > a.width ? b : a))
      : all.reduce((a, b) => (b.width < a.width ? b : a));
  return pick.url;
}

/** The first `CLIP_LIMITS.pictures` distinct pictures stay; the rest become their alt text. */
function limitPictures(out: Document): string[] {
  const kept: string[] = [];
  for (const img of [...out.querySelectorAll('img')]) {
    const src = img.getAttribute('src') ?? '';
    if (kept.includes(src)) continue;
    if (kept.length < CLIP_LIMITS.pictures && /^https?:/i.test(src)) {
      kept.push(src);
      continue;
    }
    const alt = img.getAttribute('alt')?.trim();
    if (alt) img.replaceWith(out.createTextNode(alt));
    else img.remove();
  }
  return kept;
}

/**
 * The note's title is the page's, so a first heading that repeats it goes, and the rest move
 * down so the highest is a level 2 (`##`).
 */
function tidyHeadings(out: Document, title: string | null): void {
  const headings = () => [...out.body.querySelectorAll('h1, h2, h3, h4, h5, h6')];
  const first = headings()[0];
  if (first && title && same(first.textContent ?? '', title)) first.remove();
  const all = headings();
  if (all.length === 0) return;
  const top = Math.min(...all.map((h) => Number(h.tagName[1])));
  const shift = 2 - top;
  if (shift <= 0) return;
  for (const h of all) {
    const level = Math.min(6, Number(h.tagName[1]) + shift);
    const next = out.createElement(`h${level}`);
    next.append(...h.childNodes);
    h.replaceWith(next);
  }
}

/** The article's own "By Ada Gardener" line goes: the note's credit line says it. */
function dropByline(out: Document, byline: string | null): void {
  if (!byline) return;
  const first = [...out.body.querySelectorAll('p')].find((p) => (p.textContent ?? '').trim());
  const text = (first?.textContent ?? '').trim().replace(/^by\s+/i, '');
  if (first && same(text, byline)) first.remove();
}

/** `2026-12-01` from a date the page gives, or null. */
function day(value: string | null | undefined): string | null {
  if (!value) return null;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  return date.toISOString().slice(0, 10);
}

/** `1 December 2026`. */
function longDay(iso: string): string {
  return new Intl.DateTimeFormat('en-GB', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(new Date(`${iso}T00:00:00Z`));
}

function escapeMarkdown(text: string): string {
  return text.replace(/([\\`*_[\]<>#|])/g, '\\$1');
}
