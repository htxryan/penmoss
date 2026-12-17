/**
 * Outliner (PEN-361): Move Item Up and Move Item Down take the caret's list item with the items
 * under it past its neighbour at the same level. Plain functions of the list the app sends; the
 * app moves its own nodes, so comments and marks go with them.
 */

export interface ListItem {
  readonly id: string;
  readonly depth: number;
  readonly text: string;
  readonly checked: boolean | null;
}

export interface List {
  readonly items: readonly ListItem[];
  readonly cursor: string;
}

/** The end (exclusive) of the item at `start` with every item under it. */
function blockEnd(items: readonly ListItem[], start: number): number {
  const depth = items[start]!.depth;
  let end = start + 1;
  while (end < items.length && items[end]!.depth > depth) end++;
  return end;
}

/**
 * The list with the caret's item (and its children) moved past its neighbour at its level, up
 * or down; null when it has none that way (the first or last of its parent's items).
 */
export function moveItem(list: List, direction: -1 | 1): ListItem[] | null {
  const items = list.items;
  const at = items.findIndex((item) => item.id === list.cursor);
  if (at < 0) return null;
  const depth = items[at]!.depth;
  const end = blockEnd(items, at);
  if (direction < 0) {
    let before = at - 1;
    while (before >= 0 && items[before]!.depth > depth) before--;
    if (before < 0 || items[before]!.depth !== depth) return null;
    return [
      ...items.slice(0, before),
      ...items.slice(at, end),
      ...items.slice(before, at),
      ...items.slice(end),
    ];
  }
  if (end >= items.length || items[end]!.depth !== depth) return null;
  const after = blockEnd(items, end);
  return [
    ...items.slice(0, at),
    ...items.slice(end, after),
    ...items.slice(at, end),
    ...items.slice(after),
  ];
}
