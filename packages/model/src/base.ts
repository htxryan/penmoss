/**
 * A base's definition in its Yjs document (PEN-27, B3): one `meta` attribute per part, so two
 * devices changing different parts both keep their change, and the last writer wins on one part.
 *
 * - `base/filters`: the base's own filter (the whole tree; absent: every note).
 * - `base/formula/<name>`, `base/summary/<name>`, `base/property/<key>`: `{ v, o }`, a value and
 *   a fractional order key, as properties are (`./properties`).
 * - `base/view/<id>`: `{ v, o }`, one view (everything but its id), so views merge one by one.
 * - `base/newIn`: New Notes Go In's folder id (absent: Automatic, B10).
 * - `base/extra`: top-level keys of an imported file Penmoss doesn't know.
 *
 * The base's name is the document's title, as a note's is: it names the `.base` file.
 */
import {
  type BaseDefinition,
  type BaseFilter,
  type BaseView,
  type JsonValue,
} from '@penmoss/core/bases';
import { keyBetween, orderAt } from '@penmoss/core/workspace';
import * as Y from '@y/y';
import { NOTE_META, readIdentity } from './note';

const FILTERS = 'base/filters';
const NEW_IN = 'base/newIn';
const EXTRA = 'base/extra';
const PREFIX = {
  formula: 'base/formula/',
  summary: 'base/summary/',
  property: 'base/property/',
  view: 'base/view/',
} as const;
type Part = keyof typeof PREFIX;

interface Entry<T> {
  readonly v: T;
  readonly o: string;
}

/** Whether the document is a base. */
export function isBase(doc: Y.Doc): boolean {
  return readIdentity(doc).kind === 'base';
}

function entries<T>(doc: Y.Doc, part: Part): Array<{ key: string } & Entry<T>> {
  const prefix = PREFIX[part];
  const out: Array<{ key: string } & Entry<T>> = [];
  for (const [attr, value] of doc.get(NOTE_META).attrEntries()) {
    const name = String(attr);
    if (!name.startsWith(prefix)) continue;
    const entry = value as Partial<Entry<T>> | null;
    if (
      entry &&
      typeof entry === 'object' &&
      typeof entry.o === 'string' &&
      entry.v !== undefined
    ) {
      out.push({ key: name.slice(prefix.length), v: entry.v, o: entry.o });
    }
  }
  return out.sort((a, b) =>
    a.o < b.o ? -1 : a.o > b.o ? 1 : a.key < b.key ? -1 : a.key > b.key ? 1 : 0,
  );
}

function record<T>(doc: Y.Doc, part: Part): Record<string, T> {
  const out: Record<string, T> = {};
  for (const each of entries<T>(doc, part)) out[each.key] = each.v;
  return out;
}

type StoredView = Omit<BaseView, 'id'>;

/** The base's definition as the document holds it now. */
export function readBase(doc: Y.Doc): BaseDefinition {
  const meta = doc.get(NOTE_META);
  const filters = meta.getAttr(FILTERS) as BaseFilter | undefined | null;
  const newIn: unknown = meta.getAttr(NEW_IN);
  const extra = meta.getAttr(EXTRA) as Record<string, JsonValue> | undefined | null;
  return {
    ...(filters !== undefined && filters !== null ? { filters } : {}),
    formulas: record<string>(doc, 'formula'),
    properties: record<Record<string, JsonValue>>(doc, 'property'),
    summaries: record<string>(doc, 'summary'),
    views: entries<StoredView>(doc, 'view').map(({ key, v }) => ({ ...v, id: key })),
    ...(typeof newIn === 'string' && newIn ? { newNotesIn: newIn } : {}),
    ...(extra && typeof extra === 'object' && Object.keys(extra).length ? { extra } : {}),
  };
}

function same(a: unknown, b: unknown): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

/** Sets one keyed part, keeping its place, or adding it last; `null` removes it. */
function setPart<T>(
  doc: Y.Doc,
  part: Part,
  key: string,
  value: T | null,
  before?: string | null,
): void {
  const meta = doc.get(NOTE_META);
  const attr = `${PREFIX[part]}${key}`;
  if (value === null) {
    if (meta.hasAttr(attr)) meta.deleteAttr(attr);
    return;
  }
  const current = meta.getAttr(attr) as Entry<T> | undefined;
  let order = current?.o;
  if (order === undefined || before !== undefined) {
    const list = entries<T>(doc, part).filter((each) => each.key !== key);
    if (before === undefined || before === null) {
      order = order ?? keyBetween(list.at(-1)?.o ?? null, null);
      if (before === null) order = keyBetween(list.at(-1)?.o ?? null, null);
    } else {
      const at = list.findIndex((each) => each.key === before);
      // Two parts added on two devices may share a key: those in the way take their own.
      const place = orderAt(
        list.map((each) => ({ position: each.o })),
        at < 0 ? list.length : at,
      );
      order = place.position;
      for (const { index, position } of place.respace) {
        const { key: other, v } = list[index]!;
        meta.setAttr(`${PREFIX[part]}${other}`, { v, o: position });
      }
    }
  }
  const entry: Entry<T> = { v: value, o: order };
  if (current && same(current, entry)) return;
  meta.setAttr(attr, entry);
}

/** Makes the base's definition exactly `base` (a new base, an import, an agent's whole file). */
export function writeBase(doc: Y.Doc, base: BaseDefinition, origin: unknown = null): void {
  doc.transact(() => {
    const meta = doc.get(NOTE_META);
    setFilters(doc, base.filters ?? null);
    setNewNotesIn(doc, base.newNotesIn ?? null);
    if (base.extra && Object.keys(base.extra).length) {
      if (!same(meta.getAttr(EXTRA), base.extra)) meta.setAttr(EXTRA, base.extra);
    } else if (meta.hasAttr(EXTRA)) meta.deleteAttr(EXTRA);
    const parts: Array<[Part, Array<[string, unknown]>]> = [
      ['formula', Object.entries(base.formulas)],
      ['summary', Object.entries(base.summaries)],
      ['property', Object.entries(base.properties)],
      ['view', base.views.map(({ id, ...view }) => [id, view])],
    ];
    for (const [part, wanted] of parts) {
      const keep = new Set(wanted.map(([key]) => key));
      for (const each of entries(doc, part)) {
        if (!keep.has(each.key)) meta.deleteAttr(`${PREFIX[part]}${each.key}`);
      }
      let previous: string | null = null;
      for (const [key, value] of wanted) {
        const order: string = keyBetween(previous, null);
        previous = order;
        const attr = `${PREFIX[part]}${key}`;
        const entry = { v: value, o: order };
        if (!same(meta.getAttr(attr), entry)) meta.setAttr(attr, entry);
      }
    }
  }, origin);
}

/** Sets the base's own filter ("All Views"); null: every note. */
export function setFilters(doc: Y.Doc, filters: BaseFilter | null, origin: unknown = null): void {
  doc.transact(() => {
    const meta = doc.get(NOTE_META);
    if (filters === null) {
      if (meta.hasAttr(FILTERS)) meta.deleteAttr(FILTERS);
    } else if (!same(meta.getAttr(FILTERS), filters)) {
      meta.setAttr(FILTERS, filters);
    }
  }, origin);
}

/** Sets a formula's expression (a new one goes last); null removes it. */
export function setFormula(
  doc: Y.Doc,
  name: string,
  expression: string | null,
  origin: unknown = null,
): void {
  doc.transact(() => setPart(doc, 'formula', name, expression), origin);
}

/** Sets a property's configuration (its `displayName` …); null or `{}` removes it. */
export function setPropertyConfig(
  doc: Y.Doc,
  key: string,
  config: Readonly<Record<string, JsonValue>> | null,
  origin: unknown = null,
): void {
  const value = config && Object.keys(config).length ? config : null;
  doc.transact(() => setPart(doc, 'property', key, value), origin);
}

/**
 * Sets a view: an existing one keeps its place, a new one goes last, or before the view
 * `before` names (null: last).
 */
export function setView(
  doc: Y.Doc,
  view: BaseView,
  origin: unknown = null,
  before?: string | null,
): void {
  const { id, ...rest } = view;
  doc.transact(() => setPart<StoredView>(doc, 'view', id, rest, before), origin);
}

/** Removes a view. */
export function removeView(doc: Y.Doc, id: string, origin: unknown = null): void {
  doc.transact(() => setPart(doc, 'view', id, null), origin);
}

/** Sets New Notes Go In: a folder id, or null for Automatic. */
export function setNewNotesIn(doc: Y.Doc, folderId: string | null, origin: unknown = null): void {
  doc.transact(() => {
    const meta = doc.get(NOTE_META);
    if (folderId) {
      if (meta.getAttr(NEW_IN) !== folderId) meta.setAttr(NEW_IN, folderId);
    } else if (meta.hasAttr(NEW_IN)) meta.deleteAttr(NEW_IN);
  }, origin);
}

/** Whether a `meta` attribute is part of a base's definition (copying a base copies them). */
export function isBaseAttr(attr: string): boolean {
  return attr.startsWith('base/');
}
