/**
 * ProseMirror document JSON (`DocJson`) and shared tree-walking / inline-text helpers.
 * DOM-free and Yjs-free: reads JSON from `PMNode.toJSON()` or `@penmoss/model`'s `bodyJson()`.
 */

/** Node names of every list in a note's document. */
export const LIST_TYPES: ReadonlySet<string> = new Set(['bulletList', 'orderedList', 'taskList']);

/** Node names of every list item in a note's document. */
export const LIST_ITEM_TYPES: ReadonlySet<string> = new Set(['listItem', 'taskItem']);

/** ProseMirror JSON node shape shared by links, sections, tasks, imports, and record extraction. */
export interface DocJson {
  readonly type?: string;
  readonly attrs?: Readonly<Record<string, unknown>> | undefined;
  readonly content?: readonly DocJson[] | undefined;
  readonly text?: string | undefined;
  readonly marks?:
    | readonly { readonly type: string; readonly attrs?: Readonly<Record<string, unknown>> }[]
    | undefined;
}

/**
 * Depth-first pre-order walk over a `DocJson` tree.
 * Return `false` from `visit` to skip descending into a node's `content`.
 */
export function walkDoc<T extends { readonly content?: readonly T[] | undefined }>(
  node: T,
  visit: (node: T) => boolean | void,
): void {
  if (visit(node) === false) return;
  for (const child of node.content ?? []) walkDoc(child, visit);
}

/** Whether `node` directly contains inline text or wikilink children (a textblock). */
export function isInlineContainer(node: DocJson): boolean {
  return (node.content ?? []).some((child) => child.type === 'text' || child.type === 'wikilink');
}

export interface DocInlineTextOptions {
  /** Renders a `wikilink` node to text; defaults to `alias || title || target`. */
  readonly wikilink?: (node: DocJson) => string;
  /** String emitted for `hardBreak` nodes (default `''`). */
  readonly hardBreak?: string;
  /** Walk nested nodes recursively instead of only direct `node.content` (default `false`). */
  readonly recurse?: boolean;
}

function defaultWikilinkText(node: DocJson): string {
  const alias = typeof node.attrs?.['alias'] === 'string' ? node.attrs['alias'] : '';
  const title = typeof node.attrs?.['title'] === 'string' ? node.attrs['title'] : '';
  const target = typeof node.attrs?.['target'] === 'string' ? node.attrs['target'] : '';
  return alias || title || target;
}

/** Plain inline text of a `DocJson` node (text runs, wikilink labels, optional hard breaks). */
export function docInlineText(node: DocJson, options: DocInlineTextOptions = {}): string {
  const wikilink = options.wikilink ?? defaultWikilinkText;
  const hardBreak = options.hardBreak ?? '';
  if (options.recurse) {
    if (typeof node.text === 'string') return node.text;
    if (node.type === 'hardBreak') return hardBreak;
    if (node.type === 'wikilink') return wikilink(node);
    if (!node.content) return '';
    let out = '';
    for (const child of node.content) out += docInlineText(child, options);
    return out;
  }
  let out = '';
  for (const child of node.content ?? []) {
    if (typeof child.text === 'string') out += child.text;
    else if (child.type === 'hardBreak') out += hardBreak;
    else if (child.type === 'wikilink') out += wikilink(child);
  }
  return out;
}
