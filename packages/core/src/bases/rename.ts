/**
 * Renaming a property in a base (PEN-377): when the Properties page renames `status` to `stage`
 * in every note, each base that names it is rewritten too, so its columns, sorts, groups, filters
 * and formulas keep working. Expressions change only where they name the note's property
 * (`status`, `note.status`, `note["status"]`): a function, a method, `file.…`, `formula.…` and
 * text in quotes stay as they are. An expression that doesn't parse is left alone.
 */
import type { BaseDefinition, BaseFilter, BaseSort, BaseView, JsonValue } from './definition';
import { parseExpression, type ExprNode } from './expr/parser';

const IDENTIFIER = /^[A-Za-z_][A-Za-z0-9_]*$/;

/** The names an expression can't use bare: they mean something else. */
const RESERVED = new Set([
  'note',
  'file',
  'formula',
  'this',
  'value',
  'index',
  'values',
  'true',
  'false',
  'null',
]);

/** How an expression names property `name` of the note. */
function reference(name: string, bare: boolean): string {
  if (IDENTIFIER.test(name) && !RESERVED.has(name)) return bare ? name : `note.${name}`;
  return `note[${JSON.stringify(name)}]`;
}

/** `text` with property `from` renamed `to` where it names the note's property. */
export function renameInExpression(text: string, from: string, to: string): string {
  const parsed = parseExpression(text);
  if (!parsed.ok) return text;
  const edits: { start: number; end: number; text: string }[] = [];
  const walk = (node: ExprNode, callee = false): void => {
    switch (node.type) {
      case 'name':
        if (!callee && node.name === from) edits.push({ ...node, text: reference(to, true) });
        return;
      case 'member':
        if (node.object.type === 'name' && node.object.name === 'note' && node.name === from) {
          edits.push({ start: node.start, end: node.end, text: reference(to, false) });
          return;
        }
        walk(node.object);
        return;
      case 'index':
        if (
          node.object.type === 'name' &&
          node.object.name === 'note' &&
          node.index.type === 'string' &&
          node.index.value === from
        ) {
          edits.push({ start: node.start, end: node.end, text: reference(to, false) });
          return;
        }
        walk(node.object);
        walk(node.index);
        return;
      case 'call':
        walk(node.callee, node.callee.type === 'name');
        for (const arg of node.args) walk(arg);
        return;
      case 'unary':
        walk(node.operand);
        return;
      case 'binary':
        walk(node.left);
        walk(node.right);
        return;
      case 'list':
        for (const item of node.items) walk(item);
        return;
      case 'object':
        for (const entry of node.entries) walk(entry.value);
        return;
      default:
        return;
    }
  };
  walk(parsed.node);
  let out = text;
  for (const edit of edits.sort((a, b) => b.start - a.start)) {
    out = out.slice(0, edit.start) + edit.text + out.slice(edit.end);
  }
  return out;
}

function renameFilter(filter: BaseFilter, from: string, to: string): BaseFilter {
  if (typeof filter === 'string') return renameInExpression(filter, from, to);
  if ('and' in filter) return { and: filter.and.map((each) => renameFilter(each, from, to)) };
  if ('or' in filter) return { or: filter.or.map((each) => renameFilter(each, from, to)) };
  return { not: filter.not.map((each) => renameFilter(each, from, to)) };
}

/** A column or sort id (`status`, `note.status`) renamed, keeping how it was written. */
function renameId(id: string, from: string, to: string): string {
  if (id === from) return to;
  if (id === `note.${from}`) return `note.${to}`;
  return id;
}

/** A column's property, however it is written (`status`, `note.status`). */
const bare = (id: string) => (id.startsWith('note.') ? id.slice(5) : id);

/** Ids in order, the second naming the same property gone (a rename into one there, B4). */
function distinct<T>(items: readonly T[], id: (item: T) => string): T[] {
  const seen = new Set<string>();
  return items.filter((item) => {
    const key = bare(id(item));
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function renameKeys<V>(
  record: Readonly<Record<string, V>>,
  from: string,
  to: string,
): Record<string, V> {
  const out: Record<string, V> = {};
  const named = new Set(Object.keys(record).map(bare));
  for (const [key, value] of Object.entries(record)) {
    const renamed = renameId(key, from, to);
    // Renamed into a property the base already sets: the one it had keeps its settings (B4).
    if (renamed !== key && named.has(bare(renamed))) continue;
    Object.defineProperty(out, renamed, {
      value,
      enumerable: true,
      writable: true,
      configurable: true,
    });
  }
  return out;
}

const renameSort = (sort: BaseSort, from: string, to: string): BaseSort => ({
  ...sort,
  property: renameId(sort.property, from, to),
});

function renameView(view: BaseView, from: string, to: string): BaseView {
  const settings = view.settings
    ? Object.fromEntries(
        Object.entries(view.settings).map(([key, value]): [string, JsonValue] => [
          key,
          // A setting that names a property (a Map's coordinates, a card's picture).
          typeof value === 'string' && value === `note.${from}` ? `note.${to}` : value,
        ]),
      )
    : undefined;
  return {
    ...view,
    ...(view.filters !== undefined ? { filters: renameFilter(view.filters, from, to) } : {}),
    ...(view.order
      ? {
          order: distinct(
            view.order.map((id) => renameId(id, from, to)),
            (id) => id,
          ),
        }
      : {}),
    ...(view.sort
      ? {
          sort: distinct(
            view.sort.map((sort) => renameSort(sort, from, to)),
            (sort) => sort.property,
          ),
        }
      : {}),
    ...(view.groupBy ? { groupBy: renameSort(view.groupBy, from, to) } : {}),
    ...(view.summaries ? { summaries: renameKeys(view.summaries, from, to) } : {}),
    ...(settings ? { settings } : {}),
  };
}

/**
 * The base with property `from` renamed `to` everywhere it names it, or null when it doesn't name
 * it at all (so nothing is written).
 */
export function renameInBase(
  base: BaseDefinition,
  from: string,
  to: string,
): BaseDefinition | null {
  if (from === to) return null;
  const next: BaseDefinition = {
    ...base,
    ...(base.filters !== undefined ? { filters: renameFilter(base.filters, from, to) } : {}),
    formulas: Object.fromEntries(
      Object.entries(base.formulas).map(([name, text]) => [
        name,
        renameInExpression(text, from, to),
      ]),
    ),
    properties: renameKeys(base.properties, from, to),
    summaries: Object.fromEntries(
      Object.entries(base.summaries).map(([name, text]) => [
        name,
        renameInExpression(text, from, to),
      ]),
    ),
    views: base.views.map((view) => renameView(view, from, to)),
  };
  return JSON.stringify(next) === JSON.stringify(base) ? null : next;
}

/** Whether the base names the note's property `name` anywhere: a column, a filter, a formula. */
export const namesProperty = (base: BaseDefinition, name: string): boolean =>
  renameInBase(base, name, `${name} `) !== null;
