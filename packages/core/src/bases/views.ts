/**
 * A base's views as every client edits them (PEN-269, PEN-271): the properties a view can show
 * with their types, a view's settings, the layouts, header sorting and the formula editor's
 * check. The Mac and the browser app use them on the document; Android's engine page uses them
 * for the phone's sheets, so both clients say and do the same.
 */
import { ulid } from '../ids';
import { type PropertySchema, type PropertyType, propertyType } from '../properties';
import { type ConditionKind, conditionKind } from './conditions';
import {
  type BaseDefinition,
  type BaseSort,
  type BaseView,
  type JsonValue,
  uniqueViewName,
} from './definition';
import { evaluateText } from './expr/evaluate';
import { parseExpression } from './expr/parser';
import { TYPE_WORDS, toText, typeOf } from './expr/values';
import type { BaseFile } from './expr/values';
import { propertyLabel } from './query';

/** Where a property comes from: a note's own, a file fact or one of the base's formulas. */
type PropertySource = 'note' | 'file' | 'formula';

export interface BaseProperty {
  /** As a view's `order` writes it: `status`, `file.name`, `formula.age`. */
  readonly id: string;
  readonly label: string;
  readonly source: PropertySource;
  /** A note property's type: the schema's, else the type its values have. */
  readonly type?: PropertyType;
}

/** The file facts a view can show, in the order Properties lists them. */
const FILE_FACTS: readonly { id: string; type?: PropertyType }[] = [
  { id: 'file.name' },
  { id: 'file.key' },
  { id: 'file.folder' },
  { id: 'file.tags', type: 'list' },
  { id: 'file.ctime', type: 'datetime' },
  { id: 'file.mtime', type: 'datetime' },
  { id: 'file.size', type: 'number' },
  { id: 'file.links', type: 'list' },
  { id: 'file.backlinks', type: 'list' },
  { id: 'file.ext' },
  { id: 'file.path' },
];

/** The kind of property, as Properties says it beside each one. */
export function sourceName(property: BaseProperty): string {
  if (property.source === 'formula') return 'Formula';
  if (property.source === 'file') return 'File Fact';
  switch (property.type) {
    case 'number':
      return 'Number';
    case 'checkbox':
      return 'Checkbox';
    case 'date':
      return 'Date';
    case 'datetime':
      return 'Date and Time';
    case 'list':
      return 'List';
    case 'select':
      return 'Select';
    case 'multiselect':
      return 'Multi-select';
    default:
      return 'Text';
  }
}

/** A bare note property's name (`note.status` → `status`); null for a file fact or formula. */
export function noteProperty(id: string): string | null {
  if (id.startsWith('file.') || id.startsWith('formula.')) return null;
  return id.startsWith('note.') ? id.slice(5) : id;
}

/**
 * Every property the base's views can show: the notes' own (with the schema's types), the file
 * facts and the base's formulas, each once.
 */
export function baseProperties(
  base: BaseDefinition,
  files: readonly BaseFile[],
  schema: PropertySchema,
): BaseProperty[] {
  const types = new Map<string, PropertyType>();
  for (const [name, entry] of Object.entries(schema)) types.set(name, entry.type);
  for (const file of files) {
    for (const [name, value] of Object.entries(file.properties)) {
      if (types.has(name)) continue;
      const known = file.propertyTypes?.[name];
      if (known) types.set(name, known);
      else if (value !== null) types.set(name, propertyType(value));
    }
  }
  // A name used only in the views (not in any note yet) still shows.
  for (const view of base.views) {
    for (const id of view.order ?? []) {
      const name = noteProperty(id);
      if (name !== null && !types.has(name)) types.set(name, 'text');
    }
  }
  const notes = [...types.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([name, type]): BaseProperty => ({
      id: name,
      label: propertyLabel(base, name),
      source: 'note',
      type,
    }));
  const facts = FILE_FACTS.map(({ id, type }): BaseProperty => ({
    id,
    label: propertyLabel(base, id),
    source: 'file',
    ...(type ? { type } : {}),
  }));
  const formulas = Object.keys(base.formulas).map((name): BaseProperty => ({
    id: `formula.${name}`,
    label: propertyLabel(base, `formula.${name}`),
    source: 'formula',
  }));
  return [...facts.slice(0, 1), ...notes, ...formulas, ...facts.slice(1)];
}

/** A property by its id, `status` and `note.status` alike. */
export function findProperty(
  properties: readonly BaseProperty[],
  id: string,
): BaseProperty | undefined {
  const bare = noteProperty(id) ?? id;
  return properties.find((each) => each.id === bare || each.id === id);
}

/** The kind of condition a property of the base takes. */
export function propertyConditionKind(
  properties: readonly BaseProperty[],
  id: string,
): ConditionKind {
  return conditionKind(id, findProperty(properties, id)?.type);
}

/** A view's settings with `key` set, or taken out when `value` is undefined. */
export function withSetting(view: BaseView, key: string, value: JsonValue | undefined): BaseView {
  const settings: Record<string, JsonValue> = { ...view.settings };
  if (value === undefined) delete settings[key];
  else Object.defineProperty(settings, key, { value, enumerable: true, writable: true });
  return cleanView({
    ...view,
    settings: Object.keys(settings).length ? settings : undefined,
  });
}

/** A view without the optional keys set to undefined (the document keeps only what is set). */
export function cleanView(view: {
  readonly [K in keyof BaseView]?: BaseView[K] | undefined;
}): BaseView {
  return Object.fromEntries(
    Object.entries(view).filter(([, value]) => value !== undefined),
  ) as unknown as BaseView;
}

/** A new view of `type`, named `name`, showing what the base's first view shows. */
export function newView(
  base: BaseDefinition,
  name: string,
  type: string,
  schema: PropertySchema = {},
  id: string = ulid(),
): BaseView {
  const first = base.views[0];
  const order = first?.order?.length ? [...first.order] : ['file.name'];
  // A Board's lanes start from the first Select among the columns, when there is one.
  const lanes =
    type === 'kanban'
      ? order.find((each) => {
          const property = noteProperty(each);
          return property !== null && schema[property]?.type === 'select';
        })
      : undefined;
  return {
    id,
    type,
    name: name.trim(),
    order,
    ...(lanes ? { groupBy: { property: lanes, direction: 'ASC' as const } } : {}),
  };
}

/** A copy of a view with every setting, named “Name Copy” (unique in the base). */
export function duplicateView(base: BaseDefinition, view: BaseView, id: string = ulid()): BaseView {
  const copy = JSON.parse(JSON.stringify(view)) as BaseView;
  return { ...copy, id, name: uniqueViewName(base.views, `${view.name} Copy`) };
}

/**
 * A header's sort (B5): tapping a column's name sorts by it, again reverses it; with `add`
 * (Shift-click) it goes after the current sorts, or turns round where it already is.
 */
export function sortByColumn(view: BaseView, id: string, add: boolean): BaseSort[] {
  const sorts = view.sort ?? [];
  const at = sorts.findIndex((sort) => sort.property === id);
  if (at >= 0) {
    const flipped: BaseSort = {
      property: id,
      direction: sorts[at]!.direction === 'ASC' ? 'DESC' : 'ASC',
    };
    return add ? sorts.map((sort, index) => (index === at ? flipped : sort)) : [flipped];
  }
  const sort: BaseSort = { property: id, direction: 'ASC' };
  return add ? [...sorts, sort] : [sort];
}

/** How a sort's two directions read for a property of this kind. */
export function directionWords(property: BaseProperty | undefined): [string, string] {
  const kind = conditionKind(property?.id ?? '', property?.type);
  if (kind === 'number') return ['Low to High', 'High to Low'];
  if (kind === 'date') return ['Old to New', 'New to Old'];
  if (kind === 'select') return ['Options’ Order', 'Reverse Order'];
  if (kind === 'checkbox') return ['Unchecked First', 'Checked First'];
  return ['A to Z', 'Z to A'];
}

/** A layout's name, its icon and the `type` the file writes. */
export const LAYOUTS = [
  { type: 'table', label: 'Table', icon: 'base' },
  { type: 'kanban', label: 'Board', icon: 'board' },
  { type: 'cards', label: 'Cards', icon: 'cards' },
  { type: 'list', label: 'List', icon: 'list' },
] as const;

export type LayoutType = (typeof LAYOUTS)[number]['type'];

/** Whether Penmoss shows this layout itself (a plugin's, Map among them, is drawn by its plugin). */
export function isShownLayout(type: string): type is LayoutType {
  return LAYOUTS.some((layout) => layout.type === type);
}

/** A layout's icon; a plugin's layout, or one Penmoss doesn't know, has the plugin icon. */
export function layoutIcon(type: string): (typeof LAYOUTS)[number]['icon'] | 'plugin' {
  return LAYOUTS.find((layout) => layout.type === type)?.icon ?? 'plugin';
}

/**
 * What a plugin's layout may be called (PEN-376): lower case letters, digits and dashes, not one
 * of Penmoss's own. A `.base` file names it as `type`, as Obsidian names a plugin's view.
 */
export const PLUGIN_LAYOUT = /^[a-z][a-z0-9-]{1,39}$/;

/** Whether a view of this type can be added: one of Penmoss's layouts, or a plugin's. */
export function isLayoutType(type: string): boolean {
  return isShownLayout(type) || PLUGIN_LAYOUT.test(type);
}

/** Row heights, as the file's `rowHeight` names them. */
export const ROW_HEIGHTS = { small: 34, medium: 48, tall: 72 } as const;
export type RowHeight = keyof typeof ROW_HEIGHTS;

export function rowHeightOf(view: BaseView): RowHeight {
  const value = view.settings?.['rowHeight'];
  return value === 'medium' || value === 'tall' ? value : 'small';
}

/** The file's `columnSize` key for a column: note properties with their `note.` prefix. */
export const columnSizeKey = (id: string): string =>
  id.startsWith('file.') || id.startsWith('formula.') || id.startsWith('note.') ? id : `note.${id}`;

/** A Table column's width in pixels: the file's `columnSize`, else one for its type. */
export function columnWidth(
  view: BaseView,
  id: string,
  property: BaseProperty | undefined,
): number {
  const sizes = view.settings?.['columnSize'];
  if (sizes && typeof sizes === 'object' && !Array.isArray(sizes)) {
    const known = (sizes as Record<string, unknown>)[columnSizeKey(id)];
    if (typeof known === 'number' && known >= 60) return Math.min(known, 800);
  }
  if (id === 'file.name') return 260;
  if (id === 'file.key') return 110;
  if (property?.type === 'number' || property?.type === 'checkbox') return 110;
  if (property?.type === 'date') return 130;
  return 170;
}

/** Whether the view shows its summary row (Penmoss's own key; Obsidian always shows it). */
export function showsSummaries(view: BaseView): boolean {
  return view.settings?.['penmossSummaryRow'] !== false;
}

/** A formula's name: letters, digits and _, starting with a letter or _. */
const FORMULA_NAME = /^[A-Za-z_][\w]*$/;

const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

/**
 * Add Formula…'s check as you type (PEN-269): what is wrong with the name or the formula, or,
 * when both are fine, what it gives on the first row (`sample`).
 */
export function formulaCheck(
  base: BaseDefinition,
  name: string,
  expression: string,
  sample: BaseFile | null,
): { readonly ok: boolean; readonly message: string } {
  const trimmed = name.trim();
  const parsed = expression.trim() === '' ? null : parseExpression(expression);
  if (trimmed === '') return { ok: false, message: 'Give the formula a name, such as age.' };
  if (!FORMULA_NAME.test(trimmed)) {
    return {
      ok: false,
      message: 'Use letters, digits and _ in a formula’s name, starting with a letter.',
    };
  }
  if (Object.hasOwn(base.formulas, trimmed)) {
    return { ok: false, message: `This base already has a formula called “${trimmed}”.` };
  }
  if (parsed === null) {
    return { ok: false, message: 'Write a formula, such as file.ctime.relative().' };
  }
  if (!parsed.ok) return { ok: false, message: `Can’t read this formula: ${parsed.error.message}` };
  if (!sample) return { ok: true, message: 'Reads as a formula.' };
  const tried = evaluateText(expression, { file: sample, formulas: base.formulas, this: null });
  const on = sample.name.replace(/\.md$/i, '');
  return {
    ok: true,
    message: tried.ok
      ? `${capital(TYPE_WORDS[typeOf(tried.value)])}. On ${on}: “${toText(tried.value)}”.`
      : `On ${on}: ${tried.error.message}`,
  };
}
