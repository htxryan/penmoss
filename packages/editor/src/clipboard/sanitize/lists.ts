/** Pasted HTML (T15): lists, and Word's paragraph lists. */
import type { Context, Scope } from './context';
import { copySlice, wrapMarks } from './slice';
import { isHidden, markChanges, styleOf } from './styles';

type ItemKind = { task: false } | { task: true; checked: boolean };

/** Whether a list item is a checklist item, in any of the forms editors write. */
function itemKind(item: Element): ItemKind {
  const dataType = item.getAttribute('data-type');
  if (dataType === 'taskItem') {
    const checked = item.getAttribute('data-checked');
    return { task: true, checked: checked === '' || checked === 'true' };
  }
  // Google Docs.
  if (item.getAttribute('role') === 'checkbox' && item.hasAttribute('aria-checked')) {
    return { task: true, checked: item.getAttribute('aria-checked') === 'true' };
  }
  // GitHub and plain HTML: a checkbox at the start of the item.
  const box = firstElement(item);
  const input = box?.localName === 'input' ? box : box?.querySelector(':scope > input');
  if (input?.getAttribute('type') === 'checkbox') {
    return { task: true, checked: input.hasAttribute('checked') };
  }
  // Notion.
  if (box?.classList.contains('checkbox')) {
    return { task: true, checked: box.classList.contains('checkbox-on') };
  }
  return { task: false };
}

export function firstElement(element: Element): Element | null {
  for (let child = element.firstChild; child; child = child.nextSibling) {
    if (child.nodeType === 1) return child as Element;
    if (child.nodeType === 3 && (child.nodeValue ?? '').trim()) return null;
  }
  return null;
}

export function list(element: Element, to: Element, ctx: Context, scope: Scope): void {
  const ordered = element.localName === 'ol';
  const start = Number.parseInt(element.getAttribute('start') ?? '', 10);
  const loose = element.getAttribute('data-tight') === 'false';
  // Checklist and plain items cannot share a list (no mixed lists in the schema or GFM),
  // so a run of each kind becomes its own list.
  const runs: { current: { list: Element; task: boolean } | null } = { current: null };
  let lastItem: Element | null = null;
  const open = (task: boolean): { list: Element; task: boolean } => {
    const out = ctx.out.createElement(task || !ordered ? 'ul' : 'ol');
    if (task) out.setAttribute('data-type', 'taskList');
    if (!task && ordered && start > 1 && !runs.current) out.setAttribute('start', String(start));
    if (loose) out.setAttribute('data-tight', 'false');
    if (!runs.current) copySlice(element, out, ctx);
    to.append(out);
    runs.current = { list: out, task };
    return runs.current;
  };
  for (const child of [...element.childNodes]) {
    if (child.nodeType !== 1) {
      if (lastItem && child.nodeType === 3 && (child.nodeValue ?? '').trim()) {
        ctx.walk.node(child, lastItem, ctx, scope);
      }
      continue;
    }
    const item = child as Element;
    if (item.localName === 'ul' || item.localName === 'ol') {
      // A list nested straight inside a list (Google Docs): it belongs to the item before it.
      lastItem ??= (runs.current ?? open(false)).list.appendChild(ctx.out.createElement('li'));
      list(item, lastItem, ctx, scope);
      continue;
    }
    if (item.localName !== 'li') {
      if (lastItem) ctx.walk.node(item, lastItem, ctx, scope);
      continue;
    }
    const style = styleOf(item, ctx);
    if (isHidden(item, style)) continue;
    const kind = itemKind(item);
    const current = runs.current?.task === kind.task ? runs.current : open(kind.task);
    const li = ctx.out.createElement('li');
    copySlice(item, li, ctx);
    current.list.append(li);
    lastItem = li;
    let content: Element = li;
    if (kind.task) {
      li.setAttribute('data-type', 'taskItem');
      li.setAttribute('data-checked', String(kind.checked));
      // TipTap reads a task item's content from its first <div>.
      content = li.appendChild(ctx.out.createElement('div'));
    }
    const box = kind.task ? firstElement(item) : null;
    const changes = markChanges(item, style);
    // Google Docs strikes through done items: that is the checkbox's job here.
    if (kind.task) delete changes.strike;
    const wrapped = wrapMarks(content, changes, scope, ctx);
    for (const node of [...item.childNodes]) {
      if (node === box && box !== null && isCheckbox(box)) continue;
      ctx.walk.node(node, wrapped.target, ctx, wrapped.scope);
    }
  }
}

/** The box at the start of a checklist item: an input, TipTap's label, or Notion's div. */
function isCheckbox(element: Element): boolean {
  return (
    element.localName === 'input' ||
    (element.localName === 'label' && element.querySelector('input') !== null) ||
    element.classList.contains('checkbox')
  );
}

/** `level1` from Word's `mso-list:l0 level1 lfo1`, for paragraphs Word writes as list items. */
export function wordListLevel(element: Element): { list: string; level: number } | null {
  if (element.localName !== 'p') return null;
  const match = /mso-list:\s*(l\d+)\s+level(\d+)/i.exec(element.getAttribute('style') ?? '');
  return match ? { list: match[1]!, level: Number(match[2]) } : null;
}

/** The bullet Word wrote before the text (inside its `mso-list:Ignore` span or conditional comments). */
function wordMarker(paragraph: Element): string {
  const ignored = paragraph.querySelector('span[style*="mso-list:Ignore"]');
  if (ignored) return (ignored.textContent ?? '').replace(/\u00a0/g, ' ').trim();
  let text = '';
  let inside = false;
  for (let node = paragraph.firstChild; node; node = node.nextSibling) {
    if (node.nodeType === 8) {
      const data = (node as Comment).data.trim();
      if (/^\[if\b/i.test(data)) inside = true;
      else if (/^\[endif\]/i.test(data)) break;
    } else if (inside) text += node.textContent ?? '';
  }
  return text.replace(/\u00a0/g, ' ').trim();
}

/** Turns a run of Word list paragraphs into nested lists; returns the node after the run. */
export function wordList(first: Element, to: Element, ctx: Context, scope: Scope): Node | null {
  const stack: { level: number; id: string; list: Element; item: Element | null }[] = [];
  let node: Node | null = first;
  while (node) {
    if (node.nodeType === 3 && !(node.nodeValue ?? '').trim()) {
      node = node.nextSibling;
      continue;
    }
    const info = node.nodeType === 1 ? wordListLevel(node as Element) : null;
    if (!info) break;
    const paragraph = node as Element;
    const ordered = /^(\d+|[a-z]{1,3}|[ivxlcdm]+)[.)]$/i.test(wordMarker(paragraph));
    const tag = ordered ? 'ol' : 'ul';
    while (stack.length > 0 && stack[stack.length - 1]!.level > info.level) stack.pop();
    let top = stack[stack.length - 1];
    if (top && top.level === info.level && (top.id !== info.list || top.list.localName !== tag)) {
      stack.pop();
      top = stack[stack.length - 1];
    }
    if (!top || top.level < info.level) {
      const list = ctx.out.createElement(tag);
      const parent = top ? (top.item ?? top.list.appendChild(ctx.out.createElement('li'))) : to;
      parent.append(list);
      top = { level: info.level, id: info.list, list, item: null };
      stack.push(top);
    }
    const li = ctx.out.createElement('li');
    top.list.append(li);
    top.item = li;
    // The bullet itself: the conditional comments are skipped by cleanChildren.
    const holder = paragraph.cloneNode(true) as Element;
    holder.querySelector('span[style*="mso-list:Ignore"]')?.remove();
    const wrapped = wrapMarks(li, markChanges(paragraph, styleOf(paragraph, ctx)), scope, ctx);
    ctx.walk.children(holder, wrapped.target, ctx, wrapped.scope);
    node = node.nextSibling;
  }
  return node;
}
