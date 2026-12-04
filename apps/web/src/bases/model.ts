/**
 * A base's page's data (PEN-269): the base's document as it changes, the properties its views
 * can show with their types, and the edits a view's tools make to the document.
 */
import {
  type BaseDefinition,
  type BaseFile,
  type BaseFilter,
  type BaseView,
  type ConditionKind,
  type FilterGroup,
  conditionKind,
  filterOfTree,
  filterTree,
  propertyLabel,
  uniqueViewName,
} from '@penmoss/core/bases';
import { ulid } from '@penmoss/core/ids';
import { type PropertySchema, type PropertyType, propertyType } from '@penmoss/core/properties';
import { readBase, setFilters, setView } from '@penmoss/model/base';
import { readTitle } from '@penmoss/model/note';
import type * as Y from '@y/y';
import {
  type CSSProperties,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import { useNotes } from '../notes/hooks';
import type { OpenNote } from '../notes/open-note';

/** The base's document, open while the page shows, and its title and definition as they are. */
export function useOpenBase(id: string): {
  readonly open: OpenNote | null;
  readonly title: string;
  readonly base: BaseDefinition | null;
} {
  const notes = useNotes();
  const [open, setOpen] = useState<OpenNote | null>(null);
  useEffect(() => {
    const note = notes.openNote(id);
    let live = true;
    void note.ready.then(() => {
      if (live) setOpen(note);
    });
    return () => {
      live = false;
      setOpen(null);
      note.close();
    };
  }, [notes, id]);
  const read = () =>
    open ? JSON.stringify([readTitle(open.replica.doc), readBase(open.replica.doc)]) : '';
  const subscribe = (listener: () => void) => {
    if (!open) return () => undefined;
    open.replica.doc.on('update', listener);
    return () => open.replica.doc.off('update', listener);
  };
  const state = useSyncExternalStore(subscribe, read, read);
  return useMemo(() => {
    if (!open || !state) return { open: null, title: '', base: null };
    const [title, base] = JSON.parse(state) as [string, BaseDefinition];
    return { open, title, base };
  }, [open, state]);
}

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

// ---------------------------------------------------------------------------------------------
// Edits

/** Writes a view back, keeping its place among the views. */
export function saveView(doc: Y.Doc, view: BaseView): void {
  setView(doc, view);
}

/** A view's settings with `key` set, or taken out when `value` is undefined. */
export function withSetting(view: BaseView, key: string, value: unknown): BaseView {
  const settings: Record<string, unknown> = { ...view.settings };
  if (value === undefined) delete settings[key];
  else Object.defineProperty(settings, key, { value, enumerable: true, writable: true });
  return cleanView({
    ...view,
    settings: Object.keys(settings).length ? (settings as BaseView['settings']) : undefined,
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

/** Where a filter applies: the base's own ("All Views") or the view's ("This View"). */
export type FilterScope = 'all' | 'view';

/** A filter as the builder edits it. */
export function treeOf(base: BaseDefinition, view: BaseView, scope: FilterScope): FilterGroup {
  return filterTree(scope === 'all' ? base.filters : view.filters);
}

/** Saves the builder's tree as the base's filter or the view's. */
export function saveTree(doc: Y.Doc, view: BaseView, scope: FilterScope, tree: FilterGroup): void {
  const filter: BaseFilter | undefined = filterOfTree(tree);
  if (scope === 'all') setFilters(doc, filter ?? null);
  else saveView(doc, cleanView({ ...view, filters: filter }));
}

/** A new view of `type`, named `name`, showing what the base's first view shows. */
export function newView(
  base: BaseDefinition,
  name: string,
  type: string,
  schema: PropertySchema = {},
): BaseView {
  const first = base.views[0];
  const order = first?.order?.length ? [...first.order] : ['file.name'];
  // A Board's lanes start from the first Select among the columns, when there is one.
  const lanes =
    type === 'kanban'
      ? order.find((id) => {
          const name = noteProperty(id);
          return name !== null && schema[name]?.type === 'select';
        })
      : undefined;
  return {
    id: ulid(),
    type,
    name: name.trim(),
    order,
    ...(lanes ? { groupBy: { property: lanes, direction: 'ASC' as const } } : {}),
  };
}

/** A copy of a view with every setting, named “Name Copy” (unique in the base). */
export function duplicateView(base: BaseDefinition, view: BaseView): BaseView {
  const copy = JSON.parse(JSON.stringify(view)) as BaseView;
  return { ...copy, id: ulid(), name: uniqueViewName(base.views, `${view.name} Copy`) };
}

/** What a condition's controls need to know beyond the condition. */
export interface BuilderContext {
  readonly properties: readonly BaseProperty[];
  readonly schema: PropertySchema;
  /** Every folder's path, for Is In. */
  readonly folders: readonly string[];
}

/** The kind of condition a property takes here. */
export function kindOf(context: BuilderContext, property: string): ConditionKind {
  return conditionKind(property, findProperty(context.properties, property)?.type);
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
] as const;

export type LayoutType = (typeof LAYOUTS)[number]['type'];

/** Whether Penmoss shows this layout (Obsidian's List and Map, a plugin's, are kept, not shown). */
export function isShownLayout(type: string): type is LayoutType {
  return LAYOUTS.some((layout) => layout.type === type);
}

/** A layout's icon; a layout Penmoss doesn't show has a list's. */
export function layoutIcon(type: string): (typeof LAYOUTS)[number]['icon'] | 'list' {
  return LAYOUTS.find((layout) => layout.type === type)?.icon ?? 'list';
}

/** Row heights, as the file's `rowHeight` names them. */
export const ROW_HEIGHTS = { small: 34, medium: 48, tall: 72 } as const;
export type RowHeight = keyof typeof ROW_HEIGHTS;

export function rowHeightOf(view: BaseView): RowHeight {
  const value = view.settings?.['rowHeight'];
  return value === 'medium' || value === 'tall' ? value : 'small';
}

/** Whether the view shows its summary row (Penmoss's own key; Obsidian always shows it). */
export function showsSummaries(view: BaseView): boolean {
  return view.settings?.['penmossSummaryRow'] !== false;
}

/**
 * A menu placed in the window rather than under its button (`.bx-winmenu`): above or below,
 * whichever has more room. For a menu inside something that scrolls or clips, such as the view
 * tabs' strip or the summary row at the table's foot.
 */
export function useWindowMenu(width = 176) {
  const anchor = useRef<HTMLDivElement>(null);
  const [style, setStyle] = useState<CSSProperties>({});
  const onOpenChange = (open: boolean) => {
    const box = anchor.current?.getBoundingClientRect();
    if (!open || !box) return;
    const below = window.innerHeight - box.bottom - 8;
    const above = box.top - 8;
    const px = (n: number) => `${Math.round(n)}px`;
    setStyle({
      ...(box.left + width > window.innerWidth
        ? { '--bx-mr': px(window.innerWidth - box.right) }
        : { '--bx-ml': px(box.left) }),
      ...(below >= above
        ? { '--bx-mt': px(box.bottom + 4), '--bx-mh': px(below) }
        : { '--bx-mb': px(window.innerHeight - box.top + 4), '--bx-mh': px(above) }),
    } as CSSProperties);
  };
  return { anchor, style, onOpenChange };
}
