/**
 * Footnotes and hidden comments in pasted HTML (PEN-362, PEN-366): the elements Penmoss's own copy
 * writes, kept with checked attributes so a paste into another note keeps them, as wikilinks are
 * (links.ts). Everything else about them is the editor's to draw.
 */
import type { Context, Scope } from './context';
import { copySlice } from './slice';

/** The longest label (`[^label]`) kept; core writes nothing longer as one. */
const MAX_LABEL = 200;
/** The longest comment or inline footnote kept whole; a longer one is dropped, not cut. */
const MAX_TEXT = 20_000;

function checked(raw: string | null, max: number): string | null {
  if (raw === null || raw.length > max) return null;
  // eslint-disable-next-line no-control-regex
  return /[\u0000-\u0008\u000b-\u001f\u007f]/.test(raw) ? null : raw;
}

/**
 * Writes `element` to `to` when it is a footnote or a hidden comment and answers true; false
 * leaves it to the other rules. A definition's own blocks go through `children`.
 */
export function syntaxNode(
  element: Element,
  to: Element,
  ctx: Context,
  scope: Scope,
  children: (from: Element, to: Element, ctx: Context, scope: Scope) => void,
): boolean {
  const make = (tag: string, marker: string, attr: string, value: string): Element => {
    const out = ctx.out.createElement(tag);
    copySlice(element, out, ctx);
    out.setAttribute(marker, '');
    out.setAttribute(attr, value);
    to.append(out);
    return out;
  };
  if (element.hasAttribute('data-footnote-ref')) {
    const label = checked(element.getAttribute('data-label'), MAX_LABEL);
    if (!label) return false;
    make('sup', 'data-footnote-ref', 'data-label', label).textContent = label;
    return true;
  }
  if (element.hasAttribute('data-inline-footnote')) {
    const markdown = checked(element.getAttribute('data-markdown'), MAX_TEXT);
    if (markdown === null) return false;
    make('sup', 'data-inline-footnote', 'data-markdown', markdown);
    return true;
  }
  if (element.hasAttribute('data-hidden-comment')) {
    const text = checked(element.getAttribute('data-text'), MAX_TEXT);
    if (text === null) return false;
    make('span', 'data-hidden-comment', 'data-text', text);
    return true;
  }
  if (element.hasAttribute('data-comment-block')) {
    const text = checked(element.getAttribute('data-text') ?? element.textContent, MAX_TEXT);
    if (text === null) return false;
    make('div', 'data-comment-block', 'data-text', text);
    return true;
  }
  if (element.localName === 'div' && element.hasAttribute('data-footnote-def')) {
    const label = checked(element.getAttribute('data-label'), MAX_LABEL);
    if (!label) return false;
    children(element, make('div', 'data-footnote-def', 'data-label', label), ctx, scope);
    return true;
  }
  return false;
}
