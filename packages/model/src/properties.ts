/**
 * A note's custom properties in its Yjs document (PEN-208): one `meta` attribute per property,
 * `props/<name>` = `{ v: value, o: order key }`, so two devices editing different properties
 * both keep their edits (as tags merge per tag, A73), and the last writer wins on one property.
 * The order key is a fractional index (`keyBetween`), so a note keeps the order its properties
 * were written in, on every writer. Older apps ignore these attributes and keep them.
 */
import {
  isPropertyValue,
  PROPERTY_LIMITS,
  propertyNameProblem,
  propertyValueProblem,
  type Property,
  type PropertyValue,
} from '@penmoss/core/properties';
import { keyBetween } from '@penmoss/core/workspace';
import * as Y from '@y/y';
import { NOTE_META } from './note';

const META_PROPERTY_PREFIX = 'props/';

interface Stored {
  readonly v: PropertyValue;
  readonly o: string;
}

function stored(value: unknown): Stored | null {
  if (typeof value !== 'object' || value === null) return null;
  const { v, o } = value as { v?: unknown; o?: unknown };
  return typeof o === 'string' && isPropertyValue(v === undefined ? null : v)
    ? { v: (v ?? null) as PropertyValue, o }
    : null;
}

/** Every property with its order key, in order (by key, then name, so ties read alike). */
function storedEntries(doc: Y.Doc): Array<{ name: string; v: PropertyValue; o: string }> {
  const out: Array<{ name: string; v: PropertyValue; o: string }> = [];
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
  return storedEntries(doc).map(({ name, v }) => ({ name, value: v }));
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
    return `A note can have at most ${PROPERTY_LIMITS.count} properties.`;
  }
  return null;
}

/**
 * Sets one property: an existing one keeps its place, a new one goes last. Returns false (and
 * changes nothing) when `propertyProblem` refuses it.
 */
export function setProperty(
  doc: Y.Doc,
  name: string,
  value: PropertyValue,
  origin: unknown = null,
): boolean {
  if (propertyProblem(doc, name, value) !== null) return false;
  doc.transact(() => {
    const meta = doc.get(NOTE_META);
    const current = stored(meta.getAttr(`${META_PROPERTY_PREFIX}${name}`));
    const entries = storedEntries(doc);
    const order = current?.o ?? keyBetween(entries.at(-1)?.o ?? null, null);
    meta.setAttr(`${META_PROPERTY_PREFIX}${name}`, { v: value, o: order });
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
    meta.setAttr(`${META_PROPERTY_PREFIX}${to}`, { v: current.v, o: current.o });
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
    for (const { name, value } of accepted) {
      const order: string = keyBetween(previous, null);
      previous = order;
      const attr = `${META_PROPERTY_PREFIX}${name}`;
      const current = stored(meta.getAttr(attr));
      if (current && current.o === order && JSON.stringify(current.v) === JSON.stringify(value)) {
        continue;
      }
      meta.setAttr(attr, { v: value, o: order });
    }
  }, origin);
  return refused;
}

/** The attribute names that hold properties, for copying a note's properties to another. */
export function isPropertyAttr(attr: string): boolean {
  return attr.startsWith(META_PROPERTY_PREFIX);
}
