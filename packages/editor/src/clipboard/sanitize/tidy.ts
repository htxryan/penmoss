/** Pasted HTML (T15): tidying the output. */
import { BLOCKISH, type Context, HEADINGS } from './context';

function isBlock(node: Node | null): boolean {
  return node?.nodeType === 1 && BLOCKISH.has((node as Element).localName);
}

function meaningful(node: Node | null): Node | null {
  let current = node;
  while (current && current.nodeType === 3 && !(current.nodeValue ?? '').trim()) {
    current = current.nextSibling;
  }
  return current;
}

function meaningfulBefore(node: Node | null): Node | null {
  let current = node;
  while (current && current.nodeType === 3 && !(current.nodeValue ?? '').trim()) {
    current = current.previousSibling;
  }
  return current;
}

const CONTENT_LEAVES = 'img, hr, [data-latex], table, pre';

/**
 * Removes blocks with nothing in them (Apple Notes' and Word's spacer lines)
 * and `<br>` between blocks (Google Docs separates blocks with them), and
 * merges lists that were written one item at a time (Notion).
 */
export function tidyBlocks(root: Element, ctx: Context): void {
  // List items stay, even empty: an empty checklist item is still an item.
  const blocks = root.querySelectorAll('p, div, h1, h2, h3, h4, h5, h6, blockquote');
  for (const element of [...blocks].reverse()) {
    if (!element.isConnected) continue;
    if (element.hasAttribute('data-latex') || element.hasAttribute('data-callout')) continue;
    if (element.hasAttribute('data-comment-block')) continue; // Its text is an attribute (PEN-366).

    if (ctx.fromPenmoss && (element.localName === 'p' || HEADINGS.has(element.localName))) continue;
    const text = (element.textContent ?? '').replace(/\u00a0/g, ' ').trim();
    if (text || element.querySelector(CONTENT_LEAVES)) continue;
    if (element.hasAttribute('data-pm-slice')) continue;
    element.remove();
  }
  for (const br of [...root.querySelectorAll('br')]) {
    const parent = br.parentElement;
    if (!parent || !(parent === root || BLOCKISH.has(parent.localName))) continue;
    if (parent.localName === 'td' || parent.localName === 'th') continue;
    const before = meaningfulBefore(br.previousSibling);
    const after = meaningful(br.nextSibling);
    if ((!before || isBlock(before)) && (!after || isBlock(after) || after.nodeName === 'BR')) {
      br.remove();
    }
  }
  for (const listElement of [...root.querySelectorAll('ul, ol')]) {
    if (!listElement.isConnected) continue;
    let next = meaningful(listElement.nextSibling);
    while (
      next &&
      next.nodeType === 1 &&
      (next as Element).localName === listElement.localName &&
      (next as Element).getAttribute('data-type') === listElement.getAttribute('data-type') &&
      !(next as Element).hasAttribute('data-pm-slice') &&
      continues(listElement, next as Element)
    ) {
      const following = meaningful(next.nextSibling);
      listElement.append(...next.childNodes);
      next.parentNode?.removeChild(next);
      next = following;
    }
  }
}

/** Whether `next` continues `list` (ordered lists only when their numbers run on). */
function continues(list: Element, next: Element): boolean {
  if (list.localName !== 'ol') return true;
  const start = Number.parseInt(list.getAttribute('start') ?? '1', 10) || 1;
  const nextStart = Number.parseInt(next.getAttribute('start') ?? '', 10);
  const count = [...list.children].filter((child) => child.localName === 'li').length;
  return Number.isNaN(nextStart) || nextStart === start + count;
}
