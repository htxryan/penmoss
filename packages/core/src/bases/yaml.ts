/**
 * A base's `.base` file (B3): its definition as the YAML Obsidian's Bases read, written by the
 * renderer and read back for agents and the importer. Keys come out in Obsidian's order
 * (filters, formulas, properties, summaries, views), then Penmoss's own (which Obsidian ignores),
 * then any key Penmoss doesn't know, as it came.
 */
import { Document, isMap, isSeq, parseDocument, type ToStringOptions } from 'yaml';
import type {
  BaseDefinition,
  BaseFilter,
  BaseSort,
  BaseView,
  JsonValue,
  SortDirection,
} from './definition';

const TO_STRING: ToStringOptions = { lineWidth: 0, flowCollectionPadding: false };

/** Penmoss's own top-level key for New Notes Go In; Obsidian ignores it. */
const NEW_NOTES_IN_KEY = 'penmossNewNotesIn';

/** The view keys read into a `BaseView`'s own fields; the rest go to its `settings`. */
const VIEW_KEYS = new Set([
  'type',
  'name',
  'filters',
  'order',
  'sort',
  'groupBy',
  'groupOrder',
  'summaries',
  'limit',
]);
const TOP_KEYS = new Set([
  'filters',
  'formulas',
  'properties',
  'summaries',
  'views',
  NEW_NOTES_IN_KEY,
]);

/** A view as Obsidian writes one: its keys in Obsidian's order, then its layout's settings. */
function viewObject(view: BaseView): Record<string, unknown> {
  return {
    type: view.type,
    name: view.name,
    ...(view.filters !== undefined ? { filters: view.filters } : {}),
    ...(view.groupBy ? { groupBy: view.groupBy } : {}),
    ...(view.groupOrder !== undefined ? { groupOrder: view.groupOrder } : {}),
    ...(view.order !== undefined ? { order: view.order } : {}),
    ...(view.sort?.length ? { sort: view.sort } : {}),
    ...(view.summaries && Object.keys(view.summaries).length ? { summaries: view.summaries } : {}),
    ...(view.limit !== undefined ? { limit: view.limit } : {}),
    ...view.settings,
  };
}

/** The `.base` file's text for `base`: YAML ending in a newline. */
export function baseYaml(base: BaseDefinition): string {
  const out: Record<string, unknown> = {};
  if (base.filters !== undefined) out['filters'] = base.filters;
  if (Object.keys(base.formulas).length) out['formulas'] = base.formulas;
  if (Object.keys(base.properties).length) out['properties'] = base.properties;
  if (Object.keys(base.summaries).length) out['summaries'] = base.summaries;
  out['views'] = base.views.map(viewObject);
  if (base.newNotesIn !== undefined) out[NEW_NOTES_IN_KEY] = base.newNotesIn;
  for (const [key, value] of Object.entries(base.extra ?? {})) {
    if (!(key in out)) out[key] = value;
  }
  const doc = new Document(out);
  // An empty list stays `[]` on one line, as Obsidian writes `order: []`; others are blocks.
  for (const view of isSeq(doc.get('views'))
    ? (doc.get('views') as { items: unknown[] }).items
    : []) {
    if (!isMap(view)) continue;
    for (const key of ['order', 'groupOrder']) {
      const list = view.get(key, true);
      if (isSeq(list)) list.flow = list.items.length === 0;
    }
  }
  return doc.toString(TO_STRING);
}

export interface ParsedBase {
  readonly definition: BaseDefinition;
  /** Why parts of the file were left out; empty when all of it was read. */
  readonly problems: readonly string[];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function json(value: unknown): JsonValue {
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return value;
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (Array.isArray(value)) return value.map(json);
  if (isRecord(value)) {
    const out: Record<string, JsonValue> = {};
    for (const [key, each] of Object.entries(value)) {
      // `__proto__` stays a key like any other.
      Object.defineProperty(out, key, {
        value: json(each),
        enumerable: true,
        writable: true,
        configurable: true,
      });
    }
    return out;
  }
  // Dates YAML read as timestamps, and anything else, go back as text.
  if (value instanceof Date) return value.toISOString();
  return typeof value === 'bigint' ? String(value) : null;
}

/** A filter as the file has it, or undefined (with a problem) when it isn't one. */
function readFilter(value: unknown, problems: string[], where: string): BaseFilter | undefined {
  if (typeof value === 'string') return value;
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  if (isRecord(value)) {
    const keys = Object.keys(value);
    // `filters: {}`, as Obsidian writes a filter with nothing in it: no filter.
    if (keys.length === 0) return undefined;
    const key = keys[0];
    if (keys.length === 1 && (key === 'and' || key === 'or' || key === 'not')) {
      const items = value[key];
      const list = Array.isArray(items) ? items : items === null ? [] : [items];
      const read = list
        .map((item, i) => readFilter(item, problems, `${where}.${key}[${i}]`))
        .filter((item): item is BaseFilter => item !== undefined);
      return { [key]: read } as unknown as BaseFilter;
    }
  }
  problems.push(`${where} is not a filter.`);
  return undefined;
}

function direction(value: unknown): SortDirection {
  return String(value).toUpperCase() === 'DESC' ? 'DESC' : 'ASC';
}

function readSort(value: unknown): BaseSort | undefined {
  if (isRecord(value) && typeof value['property'] === 'string') {
    return { property: value['property'], direction: direction(value['direction']) };
  }
  if (typeof value === 'string') return { property: value, direction: 'ASC' };
  return undefined;
}

function textRecord(value: unknown): Record<string, string> {
  const out: Record<string, string> = {};
  if (!isRecord(value)) return out;
  for (const [key, each] of Object.entries(value)) {
    if (typeof each === 'string') out[key] = each;
    else if (typeof each === 'number' || typeof each === 'boolean') out[key] = String(each);
  }
  return out;
}

function readView(
  value: unknown,
  index: number,
  newId: () => string,
  problems: string[],
): BaseView | null {
  if (!isRecord(value)) {
    problems.push(`views[${index}] is not a view.`);
    return null;
  }
  const settings: Record<string, JsonValue> = {};
  for (const [key, each] of Object.entries(value)) {
    if (!VIEW_KEYS.has(key)) settings[key] = json(each);
  }
  const filters =
    value['filters'] !== undefined && value['filters'] !== null
      ? readFilter(value['filters'], problems, `views[${index}].filters`)
      : undefined;
  const sorts = Array.isArray(value['sort'])
    ? value['sort'].map(readSort).filter((sort): sort is BaseSort => sort !== undefined)
    : [];
  const groupBy = readSort(value['groupBy']);
  const limit = Number(value['limit']);
  return {
    id: newId(),
    type: typeof value['type'] === 'string' ? value['type'] : 'table',
    name:
      typeof value['name'] === 'string' && value['name'].trim() !== ''
        ? value['name']
        : `View ${index + 1}`,
    ...(filters !== undefined ? { filters } : {}),
    ...(Array.isArray(value['order']) ? { order: value['order'].map(String) } : {}),
    ...(sorts.length ? { sort: sorts } : {}),
    ...(groupBy ? { groupBy } : {}),
    ...(Array.isArray(value['groupOrder']) ? { groupOrder: value['groupOrder'].map(json) } : {}),
    ...(isRecord(value['summaries']) ? { summaries: textRecord(value['summaries']) } : {}),
    ...(value['limit'] !== undefined && Number.isInteger(limit) && limit > 0 ? { limit } : {}),
    ...(Object.keys(settings).length ? { settings } : {}),
  };
}

/** A `.base` file's definition; each view gets an id from `newId`. Never throws. */
export function parseBaseYaml(text: string, newId: () => string): ParsedBase {
  const problems: string[] = [];
  const doc = parseDocument(text);
  for (const error of doc.errors) problems.push(error.message);
  const root: unknown = doc.errors.length ? {} : (doc.toJS() ?? {});
  const top = isRecord(root) ? root : {};
  if (!isRecord(root)) problems.push('The file is not a base.');
  const filters =
    top['filters'] !== undefined && top['filters'] !== null
      ? readFilter(top['filters'], problems, 'filters')
      : undefined;
  const properties: Record<string, Record<string, JsonValue>> = {};
  if (isRecord(top['properties'])) {
    for (const [key, each] of Object.entries(top['properties'])) {
      if (isRecord(each)) properties[key] = json(each) as Record<string, JsonValue>;
    }
  }
  const views = (Array.isArray(top['views']) ? top['views'] : [])
    .map((view, i) => readView(view, i, newId, problems))
    .filter((view): view is BaseView => view !== null);
  const extra: Record<string, JsonValue> = {};
  for (const [key, each] of Object.entries(top)) {
    if (!TOP_KEYS.has(key)) extra[key] = json(each);
  }
  const newNotesIn = top[NEW_NOTES_IN_KEY];
  return {
    definition: {
      ...(filters !== undefined ? { filters } : {}),
      formulas: textRecord(top['formulas']),
      properties,
      summaries: textRecord(top['summaries']),
      views,
      ...(typeof newNotesIn === 'string' && newNotesIn ? { newNotesIn } : {}),
      ...(Object.keys(extra).length ? { extra } : {}),
    },
    problems,
  };
}
