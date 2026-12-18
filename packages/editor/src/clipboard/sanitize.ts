/**
 * Pasted HTML, rewritten into the editor's own small dialect (T15).
 *
 * The input is parsed into an inert document (no scripts run, no images
 * load) and walked once; the output is built from scratch with an allow-list
 * of elements and attributes, so nothing the source wrote survives unless a
 * rule below copies it: no `style`, no event handlers, no scripts, frames or
 * forms, and only checked link and image addresses. Presentation becomes
 * structure on the way: Google Docs' and Word's bold, italic, strikethrough
 * and monospace spans become marks, Word's paragraph lists become lists,
 * checkbox lists become task lists, and the first row of a table becomes its
 * header (GFM). ProseMirror's parse rules then read the result.
 */
import { callout, codeBlock, isCallout, isMath, isPreLike, math } from './sanitize/blocks';
import {
  BLOCKS,
  CONTAINERS,
  type Context,
  DROP,
  HEADINGS,
  NO_MARKS,
  PENMOSS_MARKER,
  type SanitizeOptions,
  type SanitizedHTML,
  type Scope,
} from './sanitize/context';
import { attachment, image, link, reference } from './sanitize/links';
import { list, wordList, wordListLevel } from './sanitize/lists';
import { copySlice, wrapMarks } from './sanitize/slice';
import { isHidden, markChanges, styleOf, styleRules } from './sanitize/styles';
import { table } from './sanitize/tables';
import { syntaxNode } from './sanitize/syntax';
import { tidyBlocks } from './sanitize/tidy';

export { PENMOSS_MARKER, type SanitizedHTML, type SanitizeOptions } from './sanitize/context';
export { safeHref } from './sanitize/links';

/** Rewrites pasted HTML into clean blocks (see the module comment). */
export function sanitizeClipboardHTML(
  html: string,
  parser: DOMParser,
  options: SanitizeOptions = {},
): SanitizedHTML {
  const source = parser.parseFromString(html, 'text/html');
  const out = parser.parseFromString('<!doctype html><body></body>', 'text/html');
  const trusted = options.trustedMarker ?? '';
  const fromPenmoss =
    trusted.length >= 16 &&
    [...source.querySelectorAll(`[data-pm-slice][${PENMOSS_MARKER}]`)].some(
      (element) => element.getAttribute(PENMOSS_MARKER) === trusted,
    );
  const ctx: Context = {
    out,
    walk: { children: cleanChildren, node: cleanNode },
    options: {
      localImages: options.localImages ?? 'drop',
      remoteImages: options.remoteImages ?? 'link',
    },
    fromPenmoss,
    marker: fromPenmoss ? trusted : null,
    rules: styleRules(source),
    localImages: [],
    remoteImages: [],
  };
  const body = out.body;
  cleanChildren(source.body, body, ctx, { marks: NO_MARKS, inLink: false });
  tidyBlocks(body, ctx);
  return {
    html: body.innerHTML,
    localImages: ctx.localImages,
    remoteImages: ctx.remoteImages,
    fromPenmoss,
  };
}

function cleanChildren(from: Node, to: Element, ctx: Context, scope: Scope): void {
  let node: Node | null = from.firstChild;
  while (node) {
    // Word wraps list bullets in `<![if !supportLists]>` … `<![endif]>`, which an HTML
    // parser reads as two comments around the bullet: skip what lies between them.
    if (node.nodeType === 8 && /^\[if\b/i.test((node as Comment).data.trim())) {
      while (node && !(node.nodeType === 8 && /^\[endif\]/i.test((node as Comment).data.trim()))) {
        node = node.nextSibling;
      }
      node = node?.nextSibling ?? null;
      continue;
    }
    if (node.nodeType === 1 && wordListLevel(node as Element)) {
      node = wordList(node as Element, to, ctx, scope);
      continue;
    }
    cleanNode(node, to, ctx, scope);
    node = node.nextSibling;
  }
}

function cleanNode(node: Node, to: Element, ctx: Context, scope: Scope): void {
  if (node.nodeType === 3) {
    const text = ctx.fromPenmoss
      ? (node.nodeValue ?? '')
      : (node.nodeValue ?? '').replace(/\u00a0/g, ' ');
    if (text) to.append(ctx.out.createTextNode(text));
    return;
  }
  if (node.nodeType !== 1) return;
  const element = node as Element;
  const tag = element.localName;
  if (DROP.has(tag)) return;
  if (syntaxNode(element, to, ctx, scope, cleanChildren)) return;
  if (isMath(element)) {
    math(element, to, ctx);
    return;
  }
  const style = styleOf(element, ctx);
  if (isHidden(element, style)) return;
  if (tag === 'br') {
    to.append(ctx.out.createElement('br'));
    return;
  }
  if (tag === 'img') {
    image(element, to, ctx, scope);
    return;
  }
  if (tag === 'pre' || isPreLike(element, style)) {
    codeBlock(element, to, ctx);
    return;
  }
  if (tag === 'table') {
    table(element, to, ctx, scope);
    return;
  }
  if (tag === 'ul' || tag === 'ol') {
    list(element, to, ctx, scope);
    return;
  }
  if (tag === 'hr') {
    to.append(ctx.out.createElement('hr'));
    return;
  }
  if (element.hasAttribute('data-callout-heading')) return;
  if (isCallout(element)) {
    callout(element, to, ctx, scope);
    return;
  }
  if (tag === 'a') {
    if (element.hasAttribute('data-wikilink') && reference(element, 'a', to, ctx)) return;
    if (element.hasAttribute('data-attachment') && attachment(element, to, ctx)) return;
    link(element, to, ctx, scope);
    return;
  }
  if (tag === 'div' && element.hasAttribute('data-embed') && reference(element, 'div', to, ctx)) {
    return;
  }

  const changes = markChanges(element, style);
  let target: Element = to;
  if (BLOCKS.has(tag) || CONTAINERS.has(tag) || tag === 'li') {
    const name = BLOCKS.has(tag) ? tag : tag === 'li' ? 'li' : 'div';
    const block = ctx.out.createElement(name);
    copySlice(element, block, ctx);
    to.append(block);
    target = block;
    // A heading is bold already; its spans' weights are presentation.
    if (HEADINGS.has(tag)) delete changes.bold;
  } else if (tag === 'mark') {
    const mark = ctx.out.createElement('mark');
    to.append(mark);
    target = mark;
  }
  const wrapped = wrapMarks(target, changes, scope, ctx);
  cleanChildren(element, wrapped.target, ctx, wrapped.scope);
}
