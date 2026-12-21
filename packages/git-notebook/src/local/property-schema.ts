/**
 * Property schema inspection and updates (`propertyNames`, `propertySchema`, `setPropertySchema`,
 * `listProperties`, `propertyNotes`) for `LocalNotebook` (PEN-208, PEN-267, PEN-377).
 */
import {
  findOption,
  isChoiceType,
  optionValuesOf,
  PROPERTY_TYPES,
  propertyNameProblem,
  propertyRows,
  withOptions,
  type PropertyOption,
  type PropertyRow,
  type PropertySchemaEntry,
  type PropertyType,
  type SettablePropertyType,
} from '@penmoss/core/properties';
import { remapPropertyOptions } from '@penmoss/model/properties';
import {
  addPropertyOptions,
  readPropertySchema,
  setPropertySchemaEntry,
} from '@penmoss/model/workspace';
import type { NotebookOps } from '../ops';
import { LocalError, type NoteCatalog } from './catalog';
import { readOptions, readRenames } from './tool-args';

export class LocalPropertySchema {
  constructor(
    private readonly notes: NoteCatalog,
    private readonly ops: NotebookOps,
  ) {}

  /**
   * The properties the notebook's notes use (PEN-208): each name with the type most of its notes
   * give it and how many notes have it, by name. Add Property… suggests them on Android.
   */
  propertyNames(): { properties: Array<{ name: string; type: PropertyType; notes: number }> } {
    const seen = new Map<string, Map<PropertyType, number>>();
    for (const note of this.notes.live()) {
      for (const [name, type] of Object.entries(note.propertyTypes)) {
        const types = seen.get(name) ?? new Map<PropertyType, number>();
        types.set(type, (types.get(type) ?? 0) + 1);
        seen.set(name, types);
      }
    }
    return {
      properties: [...seen]
        .sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0))
        .map(([name, types]) => {
          const ranked = [...types].sort((a, b) => b[1] - a[1]);
          const notes = ranked.reduce((sum, [, count]) => sum + count, 0);
          return { name, type: ranked[0]![0], notes };
        }),
    };
  }

  /**
   * `get_property_schema` (PEN-267, B6): each property name the notebook gives a type, with a
   * Select's or Multi-select's options in order, their colours and how many notes hold each.
   */
  propertySchema(): {
    properties: Array<{
      name: string;
      type: SettablePropertyType;
      options?: Array<PropertyOption & { notes: number }>;
    }>;
  } {
    const schema = readPropertySchema(this.ops.workspace);
    const live = this.notes.live();
    return {
      properties: Object.entries(schema)
        .sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0))
        .map(([name, entry]) => {
          if (!isChoiceType(entry.type)) return { name, type: entry.type };
          const uses = new Map<string, number>();
          for (const note of live) {
            const value = note.properties[name];
            if (value === undefined) continue;
            for (const each of new Set(optionValuesOf(value))) {
              uses.set(each, (uses.get(each) ?? 0) + 1);
            }
          }
          return {
            name,
            type: entry.type,
            options: (entry.options ?? []).map((option) => ({
              ...option,
              notes: uses.get(option.value) ?? 0,
            })),
          };
        }),
    };
  }

  /**
   * `set_property_schema` (PEN-267, B6): gives property `name` a type for the whole notebook, or
   * none (null). For a Select or Multi-select, `options` (in order) replace its options: one
   * renamed (`renames`, old → new) is renamed in every note that holds it, and one left out is
   * cleared from them, Trash included, as Edit Options… does. Without `options`, it keeps those
   * it has and gains the values its notes hold.
   */
  setPropertySchema(input: {
    readonly name: unknown;
    readonly type: unknown;
    readonly options?: unknown;
    readonly renames?: unknown;
  }): {
    name: string;
    type: SettablePropertyType | null;
    options?: PropertyOption[];
    notes: string[];
  } {
    const name = typeof input.name === 'string' ? input.name.trim() : '';
    if (propertyNameProblem(name) !== null) {
      throw new LocalError(422, 'invalid_name', `“${name}” can’t be a property’s name`);
    }
    if (input.type !== null && !(PROPERTY_TYPES as readonly unknown[]).includes(input.type)) {
      throw new LocalError(
        422,
        'invalid_type',
        `type is one of ${PROPERTY_TYPES.join(', ')}, or null`,
      );
    }
    const type = input.type as SettablePropertyType | null;
    const workspace = this.ops.workspace;
    const current = readPropertySchema(workspace)[name];
    if (type === null) {
      setPropertySchemaEntry(workspace, name, null);
      return { name, type, notes: [] };
    }
    if (!isChoiceType(type)) {
      if (input.options !== undefined || input.renames !== undefined) {
        throw new LocalError(422, 'invalid_options', 'Only a select or multiselect has options');
      }
      setPropertySchemaEntry(workspace, name, { type });
      return { name, type, notes: [] };
    }
    const before = current?.options ?? [];
    let entry: PropertySchemaEntry;
    let renames: Record<string, string> = {};
    let deleted = new Set<string>();
    if (input.options === undefined) {
      if (input.renames !== undefined) {
        throw new LocalError(422, 'invalid_options', 'renames needs options, the list after them');
      }
      const held = this.notes.live().flatMap((note) => {
        const value = note.properties[name];
        return value === undefined ? [] : optionValuesOf(value);
      });
      entry = withOptions({ type, options: before }, held);
    } else {
      const options = readOptions(input.options, before);
      renames = readRenames(input.renames, before, options);
      const renamed = new Set(Object.keys(renames));
      deleted = new Set(
        before
          .map((option) => option.value)
          .filter((value) => !renamed.has(value) && !findOption(options, value)),
      );
      entry = { type, options };
    }
    setPropertySchemaEntry(workspace, name, entry);
    const notes: string[] = [];
    if (Object.keys(renames).length > 0 || deleted.size > 0) {
      for (const note of this.notes.all()) {
        const value = note.properties[name];
        if (value === undefined) continue;
        const held = optionValuesOf(value);
        if (!held.some((each) => deleted.has(each) || Object.hasOwn(renames, each))) continue;
        const doc = this.notes.require(note.id).doc;
        if (remapPropertyOptions(doc, name, renames, deleted)) notes.push(note.id);
      }
    }
    return {
      name,
      type,
      options: [...(readPropertySchema(workspace)[name]?.options ?? [])],
      notes,
    };
  }

  /**
   * `list_properties` (PEN-377): every custom property the live notes have, and each one the
   * schema names, with its type, how many notes have it and a choice's options.
   */
  listProperties(): { properties: PropertyRow[] } {
    return {
      properties: propertyRows(
        this.notes.live().map((note) => note.properties),
        readPropertySchema(this.ops.workspace),
      ),
    };
  }

  /**
   * The notes that have property [name] (PEN-377), by title, for the phone's Properties screen,
   * whose store doesn't hold the notes' properties.
   */
  propertyNotes(input: { readonly name: unknown }): { notes: { id: string; title: string }[] } {
    const name = typeof input.name === 'string' ? input.name : '';
    const notes = this.notes
      .live()
      .filter((note) => note.kind !== 'base' && Object.hasOwn(note.properties, name))
      .map((note) => ({ id: note.id, title: note.title }));
    notes.sort((a, b) => a.title.localeCompare(b.title, undefined, { sensitivity: 'base' }));
    return { notes };
  }

  /** Adds option values to a Select or Multi-select property schema entry if not present. */
  addPropertyOptions(name: string, values: readonly string[]) {
    const workspace = this.ops.workspace;
    const added = addPropertyOptions(workspace, name, values);
    return { added, schema: readPropertySchema(workspace)[name] ?? null };
  }
}
