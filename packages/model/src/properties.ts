/**
 * A note's custom properties in its Yjs document (PEN-208): one `meta` attribute per property,
 * `props/<name>` = `{ v: value, o: order key }`, so two devices editing different properties
 * both keep their edits (as tags merge per tag, A73), and the last writer wins on one property.
 * The order key is a fractional index (`keyBetween`), so a note keeps the order its properties
 * were written in, on every writer. Older apps ignore these attributes and keep them.
 */
import {
  remapOptions,
  isPropertyValue,
  PROPERTY_LIMITS,
  PROPERTY_NAME_PROBLEMS,
  PROPERTY_TYPES,
  propertyNameProblem,
  propertyTypeOf,
  propertyValueProblem,
  type Property,
  type PropertyType,
  type PropertyValue,
} from '@penmoss/core/properties';
import { keyBetween } from '@penmoss/core/workspace';
import * as Y from '@y/y';
import { NOTE_META } from './note';

const META_PROPERTY_PREFIX = 'props/';

type SettableType = (typeof PROPERTY_TYPES)[number];

/** `t`: an empty property's given type (`Property.type`), only while `v` is null. */
interface Stored {
  readonly v: PropertyValue;
  readonly o: string;
  readonly t?: SettableType;
}

function isSettableType(type: unknown): type is SettableType {
  return (PROPERTY_TYPES as readonly unknown[]).includes(type);
}

function stored(value: unknown): Stored | null {
  if (typeof value !== 'object' || value === null) return null;
  const { v, o, t } = value as { v?: unknown; o?: unknown; t?: unknown };
  if (typeof o !== 'string' || !isPropertyValue(v === undefined ? null : v)) return null;
  const v2 = (v ?? null) as PropertyValue;
  return { v: v2, o, ...(v2 === null && isSettableType(t) ? { t } : {}) };
}

/** What a property's attribute holds: its value, order key, and an empty one's type. */
function entry(v: PropertyValue, o: string, t: SettableType | undefined): Stored {
  return { v, o, ...(v === null && t && t !== 'text' ? { t } : {}) };
}

function asProperty(name: string, { v, t }: Stored): Property {
  return { name, value: v, ...(t ? { type: t } : {}) };
}

/** Every property with its order key, in order (by key, then name, so ties read alike). */
function storedEntries(doc: Y.Doc): Array<Stored & { name: string }> {
  const out: Array<Stored & { name: string }> = [];
  for (const [key, value] of doc.get(NOTE_META).attrEntries()) {
    const attr = String(key);
    if (!attr.startsWith(META_PROPERTY_PREFIX)) continue;
    const entry = stored(value);
    if (entry) out.push({ name: attr.slice(META_PROPERTY_PREFIX.length), ...entry });
  }
  return out.sort((a, b) =>
    a.o < b.o ? -1 : a.o > b.o ? 1 : a.name < b.name ? -1 : a.name > b.name ? 1 : 0,
  );
}

/** The note's properties, in order. */
export function readProperties(doc: Y.Doc): Property[] {
  return storedEntries(doc).map((each) => asProperty(each.name, each));
}

/** Each property's name, in order, with the type its value reads as (the note list's records). */
export function propertyTypesOf(doc: Y.Doc): Record<string, PropertyType> {
  const out: Record<string, PropertyType> = {};
  for (const each of storedEntries(doc))
    out[each.name] = propertyTypeOf(asProperty(each.name, each));
  return out;
}

/** Each property's name, in order, with its value (the records bases read, B5). */
export function propertyValuesOf(doc: Y.Doc): Record<string, PropertyValue> {
  const out: Record<string, PropertyValue> = {};
  for (const each of storedEntries(doc)) out[each.name] = each.v;
  return out;
}

/** One property's value, or undefined when the note has none of that name. */
export function readProperty(doc: Y.Doc, name: string): PropertyValue | undefined {
  return stored(doc.get(NOTE_META).getAttr(`${META_PROPERTY_PREFIX}${name}`))?.v;
}

/** Why `name` = `value` can't be set on this note (name, value or count), or null. */
export function propertyProblem(doc: Y.Doc, name: string, value: unknown): string | null {
  const problem = propertyNameProblem(name) ?? propertyValueProblem(value);
  if (problem) return problem;
  if (readProperty(doc, name) === undefined && storedEntries(doc).length >= PROPERTY_LIMITS.count) {
    return PROPERTY_NAME_PROBLEMS.count;
  }
  return null;
}

/**
 * Sets one property: an existing one keeps its place, a new one goes last. `type` is what an
 * empty value (`null`) is to be (an empty Number); without it, an empty one keeps its type.
 * Returns false (and changes nothing) when `propertyProblem` refuses it.
 */
export function setProperty(
  doc: Y.Doc,
  name: string,
  value: PropertyValue,
  origin: unknown = null,
  type?: SettableType,
): boolean {
  if (propertyProblem(doc, name, value) !== null) return false;
  doc.transact(() => {
    const meta = doc.get(NOTE_META);
    const current = stored(meta.getAttr(`${META_PROPERTY_PREFIX}${name}`));
    const entries = storedEntries(doc);
    const order = current?.o ?? keyBetween(entries.at(-1)?.o ?? null, null);
    meta.setAttr(`${META_PROPERTY_PREFIX}${name}`, entry(value, order, type ?? current?.t));
  }, origin);
  return true;
}

/** Removes one property; nothing when the note has none of that name. */
export function removeProperty(doc: Y.Doc, name: string, origin: unknown = null): void {
  const meta = doc.get(NOTE_META);
  const attr = `${META_PROPERTY_PREFIX}${name}`;
  if (!meta.hasAttr(attr)) return;
  doc.transact(() => meta.deleteAttr(attr), origin);
}

/**
 * Renames a property, keeping its value and place. False when `to` can't be a name, or the
 * note already has a property called `to` (or none called `from`).
 */
export function renameProperty(
  doc: Y.Doc,
  from: string,
  to: string,
  origin: unknown = null,
): boolean {
  if (from === to) return true;
  const meta = doc.get(NOTE_META);
  const current = stored(meta.getAttr(`${META_PROPERTY_PREFIX}${from}`));
  if (!current || propertyNameProblem(to) !== null || readProperty(doc, to) !== undefined) {
    return false;
  }
  doc.transact(() => {
    meta.deleteAttr(`${META_PROPERTY_PREFIX}${from}`);
    meta.setAttr(`${META_PROPERTY_PREFIX}${to}`, current);
  }, origin);
  return true;
}

/**
 * Makes the note's properties exactly `properties`, in that order (a create, a restored
 * version, an imported note): the ones not listed are removed, and each listed one that
 * changed is written. A property that can't be set is left out; the names left out are
 * returned.
 */
export function replaceProperties(
  doc: Y.Doc,
  properties: readonly Property[],
  origin: unknown = null,
): string[] {
  const refused: string[] = [];
  doc.transact(() => {
    const meta = doc.get(NOTE_META);
    const keep = new Set<string>();
    let previous: string | null = null;
    const accepted = properties.filter(({ name, value }) => {
      const ok =
        !keep.has(name) &&
        propertyNameProblem(name) === null &&
        propertyValueProblem(value) === null &&
        keep.size < PROPERTY_LIMITS.count;
      if (ok) keep.add(name);
      else refused.push(name);
      return ok;
    });
    for (const entry of storedEntries(doc)) {
      if (!keep.has(entry.name)) meta.deleteAttr(`${META_PROPERTY_PREFIX}${entry.name}`);
    }
    for (const { name, value, type } of accepted) {
      const order: string = keyBetween(previous, null);
      previous = order;
      const attr = `${META_PROPERTY_PREFIX}${name}`;
      const current = stored(meta.getAttr(attr));
      const next = entry(value, order, type);
      if (current && JSON.stringify(current) === JSON.stringify(next)) continue;
      meta.setAttr(attr, next);
    }
  }, origin);
  return refused;
}

/** The attribute names that hold properties, for copying a note's properties to another. */
export function isPropertyAttr(attr: string): boolean {
  return attr.startsWith(META_PROPERTY_PREFIX);
}

/**
 * Edit Options… on one note (PEN-267): its `name` property with renamed options' new text and
 * deleted options gone (`remapOptions`). True when the note changed.
 */
export function remapPropertyOptions(
  doc: Y.Doc,
  name: string,
  renames: Readonly<Record<string, string>>,
  deleted: ReadonlySet<string>,
  origin: unknown = null,
): boolean {
  const value = readProperty(doc, name);
  if (value === undefined) return false;
  const next = remapOptions(value, renames, deleted);
  if (next === undefined) return false;
  return setProperty(doc, name, next, origin);
}
