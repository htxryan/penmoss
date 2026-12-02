/** What the paste sanitizer's parts share (T15): its options, the element sets it sorts by,
 * and the walk's context and scope. */
import type { StyleRule } from './styles';

export interface SanitizeOptions {
  /**
   * What to do with `data:` and `blob:` pictures: `drop` them (keeping their
   * alt text), or `keep` them so the caller can store them (T10) and replace
   * their sources before inserting. Defaults to `drop`.
   */
  readonly localImages?: 'keep' | 'drop';
  /**
   * What to do with `https:` pictures: make each a `link` to the picture (a paste, A52), or
   * `keep` it as a picture so a web clip can fetch and store it (PEN-213) and replace its
   * source before inserting. Defaults to `link`.
   */
  readonly remoteImages?: 'keep' | 'link';
  /**
   * This install's clipboard token (token.ts). HTML is Penmoss's own only when
   * its marker carries this value; without it nothing is.
   */
  readonly trustedMarker?: string | undefined;
}

export interface SanitizedHTML {
  readonly html: string;
  /** The `data:` and `blob:` sources kept in `html` (with `localImages: 'keep'`), once each. */
  readonly localImages: readonly string[];
  /** The `http(s):` sources kept in `html` (with `remoteImages: 'keep'`), once each, in order. */
  readonly remoteImages: readonly string[];
  /**
   * Whether the HTML carries this install's clipboard marker (copied from a
   * note). It only keeps a copy between notes exact (a code block's language as
   * written, empty paragraphs, header cells): no rule that keeps out scripts,
   * styles, unsafe addresses or remote pictures depends on it.
   */
  readonly fromPenmoss: boolean;
}

/** The attribute Penmoss adds next to ProseMirror's `data-pm-slice` when it copies (its value: token.ts). */
export const PENMOSS_MARKER = 'data-penmoss';

/** At most this many `<style>` rules are read (each is checked against every element). */
export const MAX_STYLE_RULES = 500;

export const DROP = new Set([
  'script',
  'style',
  'noscript',
  'template',
  'iframe',
  'frame',
  'frameset',
  'object',
  'embed',
  'applet',
  'canvas',
  'svg',
  'video',
  'audio',
  'source',
  'track',
  'map',
  'area',
  'button',
  'select',
  'option',
  'optgroup',
  'textarea',
  'input',
  'meta',
  'link',
  'title',
  'head',
  'base',
  'colgroup',
  'col',
  'dialog',
  'datalist',
  'progress',
  'meter',
  'output',
  'portal',
  'slot',
]);

/** Elements that only group blocks: kept as a plain `div` so their contents stay separate blocks. */
export const CONTAINERS = new Set([
  'div',
  'section',
  'article',
  'main',
  'header',
  'footer',
  'nav',
  'aside',
  'figure',
  'figcaption',
  'address',
  'center',
  'details',
  'summary',
  'dl',
  'dt',
  'dd',
  'fieldset',
  'legend',
  'hgroup',
  'search',
  'form',
  'caption',
]);

export const HEADINGS = new Set(['h1', 'h2', 'h3', 'h4', 'h5', 'h6']);
/** Block elements the output keeps by name. */
export const BLOCKS = new Set([
  ...HEADINGS,
  'p',
  'blockquote',
  'ul',
  'ol',
  'li',
  'hr',
  'table',
  'pre',
]);
/** Every element the output treats as a block (for stray `<br>` and emptiness checks). */
export const BLOCKISH = new Set([
  ...BLOCKS,
  ...CONTAINERS,
  'div',
  'tr',
  'td',
  'th',
  'tbody',
  'thead',
]);

export const MONOSPACE =
  /monospace|courier|consolas|menlo|monaco|source code|fira code|fira mono|jetbrains mono|sf ?mono|roboto mono|ubuntu mono|lucida console|andale mono|dejavu sans mono|cascadia|ibm plex mono|inconsolata/i;
export const RASTER_DATA_URL = /^data:image\/(png|jpe?g|gif|webp|avif);base64,[a-z0-9+/=\s]+$/i;
export const ATTACHMENT_PATH = /^(?:\.\.\/)*attachments\/[0-9a-f]{64}\.[a-z0-9]{1,8}$/i;
export const LANGUAGE_NAME = /^[\w+#.-]{1,32}$/;
export const CALLOUT_TYPE = /^[\w-]{1,32}$/;

export type Marks = { bold: boolean; italic: boolean; strike: boolean; code: boolean };
export type Style = Map<string, string>;

/** The walk, which each element's rule calls back into for its children (so no part imports the entry). */
interface Walk {
  children(from: Node, to: Element, ctx: Context, scope: Scope): void;
  node(node: Node, to: Element, ctx: Context, scope: Scope): void;
}

export interface Context {
  readonly out: Document;
  readonly walk: Walk;
  readonly options: {
    readonly localImages: 'keep' | 'drop';
    readonly remoteImages: 'keep' | 'link';
  };
  readonly fromPenmoss: boolean;
  /** The marker value to carry through, when trusted (so a second pass trusts it too). */
  readonly marker: string | null;
  readonly rules: readonly StyleRule[];
  readonly localImages: string[];
  readonly remoteImages: string[];
}

export interface Scope {
  readonly marks: Marks;
  readonly inLink: boolean;
}

export const NO_MARKS: Marks = { bold: false, italic: false, strike: false, code: false };
