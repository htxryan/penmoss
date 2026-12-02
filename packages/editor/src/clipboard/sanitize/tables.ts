/** Pasted HTML (T15): tables. GFM cells hold one line of inline content, and the first row is
 * the header. */
import { BLOCKISH, type Context, NO_MARKS, type Scope } from './context';
import { firstElement } from './lists';
import { copySlice } from './slice';
import { styleOf } from './styles';

export function table(element: Element, to: Element, ctx: Context, scope: Scope): void {
  const rows: Element[] = [];
  const collect = (parent: Element) => {
    for (const child of parent.children) {
      if (child.localName === 'tr') rows.push(child);
      else if (['thead', 'tbody', 'tfoot'].includes(child.localName)) collect(child);
    }
  };
  collect(element);
  const fromEditor = element.hasAttribute('data-pm-slice') || ctx.fromPenmoss;
  if (rows.length === 0) return;
  const out = ctx.out.createElement('table');
  copySlice(element, out, ctx);
  const body = ctx.out.createElement('tbody');
  out.append(body);
  let width = 0;
  rows.forEach((row, rowIndex) => {
    const tr = ctx.out.createElement('tr');
    copySlice(row, tr, ctx);
    body.append(tr);
    for (const cell of row.children) {
      if (cell.localName !== 'td' && cell.localName !== 'th') continue;
      const header = fromEditor ? cell.localName === 'th' : rowIndex === 0;
      const outCell = ctx.out.createElement(header ? 'th' : 'td');
      copySlice(cell, outCell, ctx);
      const align = cellAlign(cell, ctx);
      if (align) outCell.setAttribute('align', align);
      const holder = ctx.out.createElement('div');
      ctx.walk.children(cell, holder, ctx, { ...scope, marks: NO_MARKS });
      inlineCell(holder, outCell, ctx);
      if (header && !fromEditor) unwrapWholeBold(outCell);
      tr.append(outCell);
      const span = Number.parseInt(cell.getAttribute('colspan') ?? '1', 10);
      for (let extra = 1; extra < Math.min(span, 50); extra++) {
        tr.append(ctx.out.createElement(header ? 'th' : 'td'));
      }
    }
    width = Math.max(width, tr.children.length);
  });
  if (!fromEditor) {
    for (const tr of body.children) {
      const header = tr === body.firstElementChild;
      while (tr.children.length < width) tr.append(ctx.out.createElement(header ? 'th' : 'td'));
    }
  }
  to.append(out);
}

/** A cell's alignment, from the cell or (Word) its paragraph. */
function cellAlign(cell: Element, ctx: Context): string | null {
  const read = (element: Element) => {
    const value = (element.getAttribute('align') ?? styleOf(element, ctx).get('text-align') ?? '')
      .trim()
      .toLowerCase();
    return value === 'left' || value === 'center' || value === 'right' ? value : null;
  };
  const first = firstElement(cell);
  return read(cell) ?? (first?.localName === 'p' ? read(first) : null);
}

/** Moves a cell's cleaned content into `cell` as inline content, blocks joined by `<br>`. */
function inlineCell(holder: Element, cell: Element, ctx: Context): void {
  let pendingBreak = false;
  const emit = (node: Node) => {
    if (pendingBreak && cell.childNodes.length > 0) cell.append(ctx.out.createElement('br'));
    pendingBreak = false;
    cell.append(node);
  };
  const lineEnd = () => {
    if (cell.childNodes.length > 0) pendingBreak = true;
  };
  const walk = (parent: Node) => {
    for (const node of [...parent.childNodes]) {
      if (node.nodeType === 3) {
        // Whitespace between blocks means nothing; inside a line it separates words.
        if ((node.nodeValue ?? '').trim() || (!pendingBreak && cell.childNodes.length > 0)) {
          emit(node);
        }
        continue;
      }
      if (node.nodeType !== 1) continue;
      const element = node as Element;
      const tag = element.localName;
      if (tag === 'pre') {
        lineEnd();
        const code = ctx.out.createElement('code');
        code.textContent = (element.textContent ?? '').replace(/\n/g, ' ');
        emit(code);
        lineEnd();
      } else if (tag === 'div' && element.getAttribute('data-type') === 'block-math') {
        const span = ctx.out.createElement('span');
        span.setAttribute('data-type', 'inline-math');
        span.setAttribute('data-latex', element.getAttribute('data-latex') ?? '');
        emit(span);
      } else if (tag === 'br' || tag === 'hr') {
        lineEnd();
      } else if (BLOCKISH.has(tag)) {
        lineEnd();
        walk(element);
        lineEnd();
      } else {
        emit(element);
      }
    }
  };
  walk(holder);
}

function unwrapWholeBold(cell: Element): void {
  const only = cell.children.length === 1 ? cell.firstElementChild : null;
  if (!only || only.localName !== 'strong') return;
  if ((cell.textContent ?? '').trim() !== (only.textContent ?? '').trim()) return;
  only.replaceWith(...only.childNodes);
}
