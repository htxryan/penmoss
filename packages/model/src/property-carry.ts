/**
 * Property types cross with what uses them: a notebook's schema (PEN-267) is its own, so a note or
 * base that goes to another notebook would find its Selects there as plain text, with no colours.
 */
import { namesProperty, type BaseDefinition } from '@penmoss/core/bases';
import {
  findOption,
  isChoiceType,
  optionValuesOf,
  PROPERTY_OPTION_LIMITS,
  withOptions,
  type PropertySchema,
} from '@penmoss/core/properties';
import * as Y from '@y/y';
import { readBase } from './base';
import type { NoteRecord, PropertyValues } from './record-types';
import { readPropertySchema, setPropertySchemaEntry } from './workspace';

/** What a note or base that crossed has properties in: its own values, and a base's definition. */
export interface CrossedNote {
  readonly properties: PropertyValues;
  readonly base: BaseDefinition | null;
}

export function crossedNote(
  record: Pick<NoteRecord, 'properties' | 'update'> & { readonly kind?: string },
): CrossedNote {
  const properties = record.properties ?? {};
  if (record.kind !== 'base') return { properties, base: null };
  const doc = new Y.Doc();
  try {
    Y.applyUpdate(doc, record.update);
    return { properties, base: readBase(doc) };
  } finally {
    doc.destroy();
  }
}

/**
 * Gives the notebook `doc` is of the types `from` (the other notebook's schema) has for the
 * properties `crossed` uses. A property this notebook types already keeps its type, and a Select
 * or Multi-select here gains the options the notes hold, in the colours they had. `here`: the
 * notes of this notebook, whose values become options of a Select that is new to it.
 */
export function carryPropertyTypes(
  doc: Y.Doc,
  from: PropertySchema,
  crossed: Iterable<CrossedNote>,
  here: Iterable<{ readonly properties?: PropertyValues }>,
  origin: unknown = null,
): void {
  const used = new Map<string, Set<string>>();
  for (const { properties, base } of crossed) {
    for (const [name, value] of Object.entries(properties)) {
      const values = used.get(name) ?? new Set<string>();
      for (const each of optionValuesOf(value)) values.add(each);
      used.set(name, values);
    }
    if (!base) continue;
    for (const name of Object.keys(from)) {
      if (!used.has(name) && namesProperty(base, name)) used.set(name, new Set());
    }
  }
  const schema = readPropertySchema(doc);
  doc.transact(() => {
    for (const [name, values] of used) {
      const theirs = Object.hasOwn(from, name) ? from[name]! : null;
      const ours = Object.hasOwn(schema, name) ? schema[name]! : null;
      const entry = ours ?? theirs;
      if (!entry) continue;
      if (!isChoiceType(entry.type)) {
        if (!ours) setPropertySchemaEntry(doc, name, entry, origin);
        continue;
      }
      const options = [...(entry.options ?? [])];
      for (const value of values) {
        const option = findOption(theirs?.options ?? [], value);
        if (!option || findOption(options, value)) continue;
        if (options.length < PROPERTY_OPTION_LIMITS.count) options.push(option);
      }
      const held = ours
        ? []
        : [...here].flatMap(({ properties }) =>
            properties && Object.hasOwn(properties, name) ? optionValuesOf(properties[name]!) : [],
          );
      const next = withOptions({ type: entry.type, options }, [...values, ...held]);
      setPropertySchemaEntry(doc, name, next, origin);
    }
  }, origin);
}
