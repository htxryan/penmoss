/** Pasted HTML (T15): code, math and callouts. */
import { resolveLanguage } from '../../extensions/highlight';
import {
  CALLOUT_TYPE,
  type Context,
  DROP,
  LANGUAGE_NAME,
  MONOSPACE,
  NO_MARKS,
  type Scope,
  type Style,
} from './context';
import { copySlice } from './slice';

export function isPreLike(element: Element, style: Style): boolean {
  if (element.localName !== 'div') return false;
  const whiteSpace = style.get('white-space') ?? '';
  const family = style.get('font-family') ?? style.get('font') ?? '';
  return whiteSpace.startsWith('pre') && MONOSPACE.test(family);
}

/** Text of a code block: `<br>` and line `<div>`s become line breaks, nothing else survives. */
function codeText(element: Element): string {
  let text = '';
  const walk = (node: Node) => {
    for (let child = node.firstChild; child; child = child.nextSibling) {
      if (child.nodeType === 3) text += child.nodeValue ?? '';
      else if (child.nodeType === 1) {
        const tag = (child as Element).localName;
        if (DROP.has(tag)) continue;
        if (tag === 'br') {
          text += '\n';
          continue;
        }
        const line = tag === 'div' || tag === 'p' || tag === 'li';
        if (line && text && !text.endsWith('\n')) text += '\n';
        walk(child);
        if (line && !text.endsWith('\n')) text += '\n';
      }
    }
  };
  walk(element);
  return text.replace(/\u00a0/g, ' ').replace(/\n$/, '');
}

/** A code block's language as the picker writes it (`ts` for `TypeScript`), or as given. */
function languageOf(element: Element, ctx: Context): string | null {
  if (ctx.fromPenmoss) {
    // As the note wrote it: a copy between notes changes nothing.
    const name = /(?:^|\s)language-(\S+)/.exec(element.querySelector('code')?.className ?? '')?.[1];
    return name && LANGUAGE_NAME.test(name) ? name : null;
  }
  const named = writtenLanguage(element);
  return named ? (resolveLanguage(named)?.fence ?? named) : null;
}

function writtenLanguage(element: Element): string | null {
  const candidates: Element[] = [element];
  const code = element.querySelector('code');
  if (code) candidates.push(code);
  for (let up = element.parentElement; up && candidates.length < 6; up = up.parentElement) {
    candidates.push(up);
  }
  for (const candidate of candidates) {
    const data = candidate.getAttribute('data-language') ?? candidate.getAttribute('data-lang');
    if (data && LANGUAGE_NAME.test(data)) return data.toLowerCase();
    for (const name of (candidate.getAttribute('class') ?? '').split(/\s+/)) {
      const match = /^(?:language|lang|highlight-source)-([\w+#.-]+)$/i.exec(name);
      if (match && LANGUAGE_NAME.test(match[1]!)) return match[1]!.toLowerCase();
    }
  }
  return null;
}

export function codeBlock(element: Element, to: Element, ctx: Context): void {
  const pre = ctx.out.createElement('pre');
  copySlice(element, pre, ctx);
  const code = ctx.out.createElement('code');
  const language = languageOf(element, ctx);
  if (language) code.setAttribute('class', `language-${language}`);
  const meta = element.getAttribute('data-meta');
  if (meta && ctx.fromPenmoss) pre.setAttribute('data-meta', meta);
  code.textContent = codeText(element);
  pre.append(code);
  to.append(pre);
}

export function isMath(element: Element): boolean {
  if (element.localName === 'math') return true;
  const type = element.getAttribute('data-type');
  if ((type === 'inline-math' || type === 'block-math') && element.hasAttribute('data-latex')) {
    return true;
  }
  return /\b(katex|katex-display|mwe-math-element)\b/.test(element.getAttribute('class') ?? '');
}

/** Penmoss's formulas, and KaTeX, MathJax-free MathML and Wikipedia formulas with their TeX. */
export function math(element: Element, to: Element, ctx: Context): void {
  const type = element.getAttribute('data-type');
  let latex = element.getAttribute('data-latex');
  let block = type === 'block-math';
  if (latex === null || (type !== 'inline-math' && type !== 'block-math')) {
    const annotation = element.querySelector('annotation[encoding="application/x-tex"]');
    latex = annotation?.textContent?.trim().replace(/^\{\\displaystyle (.*)\}$/s, '$1') ?? null;
    const mathElement = element.localName === 'math' ? element : element.querySelector('math');
    block =
      /\bkatex-display\b/.test(element.getAttribute('class') ?? '') ||
      element.querySelector('.katex-display') !== null ||
      mathElement?.getAttribute('display') === 'block';
  }
  if (!latex) {
    const text = (element.textContent ?? '').trim();
    if (text) to.append(ctx.out.createTextNode(text));
    return;
  }
  const node = ctx.out.createElement(block ? 'div' : 'span');
  node.setAttribute('data-type', block ? 'block-math' : 'inline-math');
  node.setAttribute('data-latex', latex);
  copySlice(element, node, ctx);
  to.append(node);
}

export function isCallout(element: Element): boolean {
  if (element.hasAttribute('data-callout')) return true;
  // Notion's callout block.
  return element.localName === 'figure' && element.classList.contains('callout');
}

export function callout(element: Element, to: Element, ctx: Context, scope: Scope): void {
  const div = ctx.out.createElement('div');
  const type = element.getAttribute('data-callout') ?? 'note';
  div.setAttribute('data-callout', CALLOUT_TYPE.test(type) ? type : 'note');
  const title = element.getAttribute('data-callout-title');
  if (title) div.setAttribute('data-callout-title', title);
  const fold = element.getAttribute('data-callout-fold');
  if (fold === '+' || fold === '-') div.setAttribute('data-callout-fold', fold);
  copySlice(element, div, ctx);
  to.append(div);
  if (element.localName === 'figure') {
    // Notion: an icon cell, then the text.
    for (const child of element.children) {
      if (child.querySelector('.icon') || child.classList.contains('icon')) continue;
      ctx.walk.node(child, div, ctx, { ...scope, marks: NO_MARKS });
    }
    return;
  }
  ctx.walk.children(element, div, ctx, { ...scope, marks: NO_MARKS });
}
