/**
 * The filter builder (PEN-269, B8): a base's or a view's filter as a tree of groups (All, Any,
 * None of the following are true) and conditions, each condition a property, an operator suited
 * to its type and a value, written as the expression it stands for. An expression the builder
 * can't show as a condition stays a formula row, kept as written. The Mac, the browser app and
 * Android's sheets build the same tree from the same functions.
 */
import type { PropertyType, PropertyValue } from '../properties';
import type { BaseFilter } from './definition';
import { type ExprNode, parseExpression } from './expr/parser';

/** What a condition's property holds, which decides its operators. */
export type ConditionKind =
  'text' | 'select' | 'number' | 'date' | 'checkbox' | 'list' | 'tags' | 'folder';

export type ConditionOp =
  | 'is'
  | 'isNot'
  | 'contains'
  | 'notContains'
  | 'isEmpty'
  | 'isNotEmpty'
  | 'atLeast'
  | 'atMost'
  | 'on'
  | 'before'
  | 'after'
  | 'checked'
  | 'unchecked'
  | 'hasAny'
  | 'hasAll'
  | 'hasNone'
  | 'hasTag'
  | 'notHasTag'
  | 'inFolder'
  | 'notInFolder';

/** Each operator as the builder names it (Title Case). */
export const CONDITION_OP_NAMES: Readonly<Record<ConditionOp, string>> = {
  is: 'Is',
  isNot: 'Is Not',
  contains: 'Contains',
  notContains: 'Does Not Contain',
  isEmpty: 'Is Empty',
  isNotEmpty: 'Is Not Empty',
  atLeast: 'Is At Least',
  atMost: 'Is At Most',
  on: 'Is On',
  before: 'Is Before',
  after: 'Is After',
  checked: 'Is Checked',
  unchecked: 'Is Not Checked',
  hasAny: 'Has Any Of',
  hasAll: 'Has All Of',
  hasNone: 'Has None Of',
  hasTag: 'Has',
  notHasTag: 'Has Not',
  inFolder: 'Is In',
  notInFolder: 'Is Not In',
};

/** The operators a kind of property offers, the first the one a new condition starts with. */
export const CONDITION_OPS: Readonly<Record<ConditionKind, readonly ConditionOp[]>> = {
  text: ['is', 'isNot', 'contains', 'notContains', 'isEmpty', 'isNotEmpty'],
  select: ['is', 'isNot', 'isEmpty', 'isNotEmpty'],
  number: ['is', 'isNot', 'atLeast', 'atMost', 'isEmpty', 'isNotEmpty'],
  date: ['on', 'before', 'after', 'isEmpty', 'isNotEmpty'],
  checkbox: ['checked', 'unchecked'],
  list: ['hasAny', 'hasAll', 'hasNone', 'isEmpty', 'isNotEmpty'],
  tags: ['hasTag', 'notHasTag'],
  folder: ['inFolder', 'notInFolder'],
};

/** Operators that take no value. */
const NO_VALUE: ReadonlySet<ConditionOp> = new Set([
  'isEmpty',
  'isNotEmpty',
  'checked',
  'unchecked',
]);

/** Whether the operator asks for a value. */
export function opTakesValue(op: ConditionOp): boolean {
  return !NO_VALUE.has(op);
}

/** A condition's value: text, a number, a date as `YYYY-MM-DD`, or several (Has Any Of). */
export type ConditionValue = string | number | boolean | readonly string[] | null;

export interface FilterCondition {
  readonly kind: 'condition';
  /** As a view's `order` writes it: `status`, `file.tags`, `formula.age`. */
  readonly property: string;
  readonly op: ConditionOp;
  readonly value: ConditionValue;
}

/** An expression the builder can't show as a condition, kept as written. */
export interface FilterFormula {
  readonly kind: 'formula';
  readonly text: string;
}

export type FilterMode = 'all' | 'any' | 'none';

export interface FilterGroup {
  readonly kind: 'group';
  readonly mode: FilterMode;
  readonly items: readonly FilterItem[];
}

export type FilterItem = FilterCondition | FilterFormula | FilterGroup;

/** The kind of condition a property takes, from its id and its type. */
export function conditionKind(property: string, type: PropertyType | undefined): ConditionKind {
  if (property === 'file.tags' || property === 'tags' || property === 'note.tags') return 'tags';
  if (property === 'file.folder') return 'folder';
  if (property === 'file.ctime' || property === 'file.mtime') return 'date';
  if (property === 'file.size') return 'number';
  if (property === 'file.links' || property === 'file.backlinks' || property === 'file.embeds') {
    return 'list';
  }
  switch (type) {
    case 'number':
      return 'number';
    case 'checkbox':
      return 'checkbox';
    case 'date':
    case 'datetime':
      return 'date';
    case 'list':
    case 'multiselect':
      return 'list';
    case 'select':
      return 'select';
    default:
      return 'text';
  }
}

/** A new condition on `property`: its kind's first operator and an empty value. */
export function newCondition(property: string, kind: ConditionKind): FilterCondition {
  const op = CONDITION_OPS[kind][0]!;
  return { kind: 'condition', property, op, value: emptyValueFor(op) };
}

/** The value a condition holds after its operator changes to `op`. */
export function emptyValueFor(op: ConditionOp): ConditionValue {
  if (!opTakesValue(op)) return null;
  if (op === 'hasAny' || op === 'hasAll' || op === 'hasNone') return [];
  return '';
}

// ---------------------------------------------------------------------------------------------
// Conditions as expressions

const IDENTIFIER = /^[A-Za-z_$][\w$]*$/;
const RESERVED = new Set(['file', 'note', 'formula', 'this', 'true', 'false', 'null', 'values']);

/** A property as an expression names it: `status`, `note["my prop"]`, `formula.age`. */
export function propertyRef(property: string): string {
  for (const kind of ['file', 'formula', 'note'] as const) {
    const prefix = `${kind}.`;
    if (!property.startsWith(prefix)) continue;
    const name = property.slice(prefix.length);
    if (kind === 'note') return propertyRef(name === '' ? property : name);
    return IDENTIFIER.test(name) ? `${kind}.${name}` : `${kind}[${JSON.stringify(name)}]`;
  }
  return IDENTIFIER.test(property) && !RESERVED.has(property)
    ? property
    : `note[${JSON.stringify(property)}]`;
}

const literal = (value: ConditionValue): string => {
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  if (value === null) return 'null';
  if (Array.isArray(value)) return value.map((each) => JSON.stringify(each)).join(', ');
  return JSON.stringify(value);
};

const text = (value: ConditionValue): string =>
  Array.isArray(value) ? value.join(', ') : value === null ? '' : String(value);

/** A condition as the expression it stands for. */
export function conditionExpression(condition: FilterCondition): string {
  const ref = propertyRef(condition.property);
  const { value } = condition;
  const list = Array.isArray(value) ? value : text(value) === '' ? [] : [text(value)];
  const args = list.map((each) => JSON.stringify(each)).join(', ');
  switch (condition.op) {
    case 'is':
      return `${ref} == ${literal(value)}`;
    case 'isNot':
      return `${ref} != ${literal(value)}`;
    case 'contains':
      return `${ref}.contains(${JSON.stringify(text(value))})`;
    case 'notContains':
      return `!${ref}.contains(${JSON.stringify(text(value))})`;
    case 'isEmpty':
      return `${ref}.isEmpty()`;
    case 'isNotEmpty':
      return `!${ref}.isEmpty()`;
    case 'atLeast':
      return `${ref} >= ${literal(value)}`;
    case 'atMost':
      return `${ref} <= ${literal(value)}`;
    case 'on':
      return `${ref}.date() == date(${JSON.stringify(text(value))})`;
    case 'before':
      return `${ref}.date() < date(${JSON.stringify(text(value))})`;
    case 'after':
      return `${ref}.date() > date(${JSON.stringify(text(value))})`;
    case 'checked':
      return `${ref} == true`;
    case 'unchecked':
      return `${ref} != true`;
    case 'hasAny':
      return `${ref}.containsAny(${args})`;
    case 'hasAll':
      return `${ref}.containsAll(${args})`;
    case 'hasNone':
      return `!${ref}.containsAny(${args})`;
    case 'hasTag':
      return `file.hasTag(${JSON.stringify(text(value).replace(/^#/, ''))})`;
    case 'notHasTag':
      return `!file.hasTag(${JSON.stringify(text(value).replace(/^#/, ''))})`;
    case 'inFolder':
      return `file.inFolder(${JSON.stringify(text(value))})`;
    case 'notInFolder':
      return `!file.inFolder(${JSON.stringify(text(value))})`;
  }
}

/** The property an expression node names (`status`, `note.status`, `file.ctime`), or null. */
function refOf(node: ExprNode): string | null {
  if (node.type === 'name') return RESERVED.has(node.name) ? null : node.name;
  if (node.type === 'member' && node.object.type === 'name') {
    const kind = node.object.name;
    if (kind === 'note') return node.name;
    if (kind === 'file' || kind === 'formula') return `${kind}.${node.name}`;
  }
  if (node.type === 'index' && node.object.type === 'name' && node.index.type === 'string') {
    const kind = node.object.name;
    if (kind === 'note') return node.index.value;
    if (kind === 'formula' || kind === 'file') return `${kind}.${node.index.value}`;
  }
  return null;
}

function literalOf(node: ExprNode): { value: ConditionValue } | null {
  if (node.type === 'string' || node.type === 'number' || node.type === 'boolean') {
    return { value: node.value };
  }
  if (node.type === 'null') return { value: null };
  if (node.type === 'unary' && node.operator === '-' && node.operand.type === 'number') {
    return { value: -node.operand.value };
  }
  return null;
}

function stringArgs(args: readonly ExprNode[]): string[] | null {
  const out: string[] = [];
  for (const arg of args) {
    if (arg.type !== 'string') return null;
    out.push(arg.value);
  }
  return out;
}

/** `ref.method(args)`: the property, the method's name and its arguments. */
function methodCall(
  node: ExprNode,
): { property: string | null; object: ExprNode; name: string; args: readonly ExprNode[] } | null {
  if (node.type !== 'call' || node.callee.type !== 'member') return null;
  return {
    property: refOf(node.callee.object),
    object: node.callee.object,
    name: node.callee.name,
    args: node.args,
  };
}

/** `date("2024-05-01")`'s text, or null. */
function dateLiteral(node: ExprNode): string | null {
  if (
    node.type === 'call' &&
    node.callee.type === 'name' &&
    node.callee.name === 'date' &&
    node.args.length === 1 &&
    node.args[0]!.type === 'string'
  ) {
    return node.args[0]!.value;
  }
  return null;
}

const NEGATED: Partial<Record<ConditionOp, ConditionOp>> = {
  contains: 'notContains',
  isEmpty: 'isNotEmpty',
  hasAny: 'hasNone',
  hasTag: 'notHasTag',
  inFolder: 'notInFolder',
};

function conditionOf(node: ExprNode): Omit<FilterCondition, 'kind'> | null {
  if (node.type === 'unary' && node.operator === '!') {
    const inner = conditionOf(node.operand);
    const op = inner && NEGATED[inner.op];
    return inner && op ? { ...inner, op } : null;
  }
  if (node.type === 'binary') {
    // `ref.date() <op> date("…")`: a date's day.
    const day = methodCall(node.left);
    const when = dateLiteral(node.right);
    if (day && day.property && day.name === 'date' && day.args.length === 0 && when !== null) {
      const op =
        node.operator === '=='
          ? 'on'
          : node.operator === '<'
            ? 'before'
            : node.operator === '>'
              ? 'after'
              : null;
      return op ? { property: day.property, op, value: when } : null;
    }
    const property = refOf(node.left);
    const right = literalOf(node.right);
    if (!property || !right) return null;
    if (right.value === true && (node.operator === '==' || node.operator === '!=')) {
      return { property, op: node.operator === '==' ? 'checked' : 'unchecked', value: null };
    }
    const op =
      node.operator === '=='
        ? 'is'
        : node.operator === '!='
          ? 'isNot'
          : node.operator === '>='
            ? 'atLeast'
            : node.operator === '<='
              ? 'atMost'
              : null;
    return op ? { property, op, value: right.value } : null;
  }
  const call = methodCall(node);
  if (!call) return null;
  if (call.object.type === 'name' && call.object.name === 'file') {
    const args = stringArgs(call.args);
    if (!args || args.length !== 1) return null;
    if (call.name === 'hasTag') return { property: 'file.tags', op: 'hasTag', value: args[0]! };
    if (call.name === 'inFolder') {
      return { property: 'file.folder', op: 'inFolder', value: args[0]! };
    }
    return null;
  }
  if (!call.property) return null;
  const args = stringArgs(call.args);
  if (!args) return null;
  if (call.name === 'isEmpty' && args.length === 0) {
    return { property: call.property, op: 'isEmpty', value: null };
  }
  if (call.name === 'contains' && args.length === 1) {
    return { property: call.property, op: 'contains', value: args[0]! };
  }
  if (call.name === 'containsAny' || call.name === 'containsAll') {
    return {
      property: call.property,
      op: call.name === 'containsAny' ? 'hasAny' : 'hasAll',
      value: args,
    };
  }
  return null;
}

/** One expression as a condition, or as a formula row when the builder can't show it. */
export function itemFromExpression(expression: string): FilterCondition | FilterFormula {
  const parsed = parseExpression(expression);
  const found = parsed.ok ? conditionOf(parsed.node) : null;
  return found ? { kind: 'condition', ...found } : { kind: 'formula', text: expression };
}

// ---------------------------------------------------------------------------------------------
// Filters as trees

const EMPTY: FilterGroup = { kind: 'group', mode: 'all', items: [] };

function itemOf(filter: BaseFilter): FilterItem {
  if (typeof filter === 'string') return itemFromExpression(filter);
  return groupOf(filter);
}

function groupOf(filter: Exclude<BaseFilter, string>): FilterGroup {
  if ('or' in filter) return { kind: 'group', mode: 'any', items: filter.or.map(itemOf) };
  if ('not' in filter) return { kind: 'group', mode: 'none', items: filter.not.map(itemOf) };
  if ('and' in filter) return { kind: 'group', mode: 'all', items: filter.and.map(itemOf) };
  return EMPTY;
}

/** A filter as the builder shows it: always a group at the top. */
export function filterTree(filter: BaseFilter | undefined): FilterGroup {
  if (filter === undefined) return EMPTY;
  if (typeof filter === 'string') {
    return filter.trim() === '' ? EMPTY : { ...EMPTY, items: [itemFromExpression(filter)] };
  }
  return groupOf(filter);
}

function filterOfItem(item: FilterItem): BaseFilter {
  if (item.kind === 'formula') return item.text;
  if (item.kind === 'condition') return conditionExpression(item);
  return filterOfGroup(item);
}

function filterOfGroup(group: FilterGroup): BaseFilter {
  const items = group.items.map(filterOfItem);
  if (group.mode === 'any') return { or: items };
  if (group.mode === 'none') return { not: items };
  return { and: items };
}

/** The tree as a filter to store; undefined when it asks nothing (no conditions at all). */
export function filterOfTree(tree: FilterGroup): BaseFilter | undefined {
  return tree.items.length === 0 ? undefined : filterOfGroup(tree);
}

/** How many conditions and formula rows the tree holds, in every group. */
export function conditionCount(tree: FilterGroup): number {
  return tree.items.reduce(
    (count, item) => count + (item.kind === 'group' ? conditionCount(item) : 1),
    0,
  );
}

/** The tree as one expression, for Edit as Formula: groups joined with &&, || and !( ). */
export function treeExpression(tree: FilterGroup): string {
  const part = (item: FilterItem): string =>
    item.kind === 'group'
      ? `(${treeExpression(item)})`
      : item.kind === 'formula'
        ? `(${item.text})`
        : conditionExpression(item);
  const parts = tree.items.map(part);
  if (parts.length === 0) return 'true';
  if (tree.mode === 'any') return parts.join(' || ');
  if (tree.mode === 'none') return `!(${parts.join(' || ')})`;
  return parts.join(' && ');
}

// ---------------------------------------------------------------------------------------------
// Header filters: a column's conditions in the view's filter

/** The places of the column's conditions: direct items of the view's top All group. */
export function columnConditions(tree: FilterGroup, property: string): number[] {
  if (tree.mode !== 'all') return [];
  const same = samePropertyAs(property);
  const out: number[] = [];
  tree.items.forEach((item, index) => {
    if (item.kind === 'condition' && same(item.property)) out.push(index);
  });
  return out;
}

const samePropertyAs = (property: string) => {
  const bare = (id: string) => (id.startsWith('note.') ? id.slice(5) : id);
  const wanted = bare(property);
  return (id: string) => bare(id) === wanted;
};

/** The view's tree with a condition added for a column (an Any or None top is kept, inside). */
export function addColumnCondition(tree: FilterGroup, condition: FilterCondition): FilterGroup {
  if (tree.mode === 'all') return { ...tree, items: [...tree.items, condition] };
  return { kind: 'group', mode: 'all', items: [tree, condition] };
}

/** The view's tree without the column's conditions (Clear). */
export function clearColumn(tree: FilterGroup, property: string): FilterGroup {
  const drop = new Set(columnConditions(tree, property));
  return { ...tree, items: tree.items.filter((_, index) => !drop.has(index)) };
}

// ---------------------------------------------------------------------------------------------
// New Note: what the filters pin

export interface PinnedByFilters {
  /** Note properties every condition of the filters' All groups sets: `status == "Reading"`. */
  readonly properties: Readonly<Record<string, PropertyValue>>;
  /** The folder a `file.inFolder("…")` of an All group names, the first one. */
  readonly folder: string | null;
}

/** What a new note made from a view must hold to show in it, as far as its filters say. */
export function pinnedByFilters(filters: readonly (BaseFilter | undefined)[]): PinnedByFilters {
  const properties: Record<string, PropertyValue> = {};
  let folder: string | null = null;
  // Defined, never assigned: a property called `__proto__` is just a property.
  const set = (name: string, value: PropertyValue) =>
    Object.defineProperty(properties, name, {
      value,
      enumerable: true,
      writable: true,
      configurable: true,
    });
  const visit = (group: FilterGroup) => {
    if (group.mode !== 'all') return;
    for (const item of group.items) {
      if (item.kind === 'group') {
        visit(item);
        continue;
      }
      if (item.kind !== 'condition') continue;
      const { property, op, value } = item;
      if (op === 'inFolder' && typeof value === 'string' && folder === null) {
        folder = value.replace(/^\/+|\/+$/g, '');
        continue;
      }
      if (property.startsWith('file.') || property.startsWith('formula.')) continue;
      const name = property.startsWith('note.') ? property.slice(5) : property;
      if (op === 'is' && value !== null && !Array.isArray(value)) set(name, value);
      else if (op === 'checked') set(name, true);
      else if ((op === 'hasAll' || op === 'hasAny') && Array.isArray(value) && value.length) {
        const list = value as readonly string[];
        set(name, op === 'hasAll' ? list.slice() : list.slice(0, 1));
      }
    }
  };
  for (const filter of filters) visit(filterTree(filter));
  return { properties, folder };
}
