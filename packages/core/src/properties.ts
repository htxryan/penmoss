/**
 * A note's custom properties (PEN-208, A1756): the frontmatter keys a note carries
 * besides Penmoss's own, Obsidian-style. A property is a name and a JSON value; its type is
 * read from the value, as Obsidian reads it (Text, Number, Checkbox, Date, Date and Time,
 * List), and any other YAML (a map, a list of maps) is kept exactly as Other. A notebook's
 * property schema (PEN-267, B6) can give a name its type instead, and Select and Multi-select
 * their options: a Select is written as text and a Multi-select as a list, so Obsidian reads
 * them as Text and List.
 *
 * The rules here are shared by the model (which stores them in `meta`), the edit engine and
 * the tools agents use, the apps' Properties sections, and the Obsidian importer.
 */

/** A property's value: what YAML and JSON hold alike. `null` is an empty property (`status:`). */
export type PropertyValue =
  | string
  | number
  | boolean
  | null
  | readonly PropertyValue[]
  | { readonly [key: string]: PropertyValue };

export interface Property {
  readonly name: string;
  readonly value: PropertyValue;
  /**
   * The type an empty property (`null`) was given in the app, so an empty Number stays a Number
   * field until it is filled in. Kept in the note, not the file (`rating:` is empty either way).
   */
  readonly type?: Exclude<PropertyType, 'other'>;
}

/** A property's type, as the apps show and set it. */
export type PropertyType =
  | 'text'
  | 'number'
  | 'checkbox'
  | 'date'
  | 'datetime'
  | 'list'
  | 'select'
  | 'multiselect'
  | 'other';

/** Every type the apps can set, in the order their Type menus list them (Other is never set). */
export const PROPERTY_TYPES = [
  'text',
  'number',
  'checkbox',
  'date',
  'datetime',
  'list',
  'select',
  'multiselect',
] as const;

/** A type the apps can set: every type but Other. */
export type SettablePropertyType = (typeof PROPERTY_TYPES)[number];

/** The types' names, as the apps show them (Title Case). */
export const PROPERTY_TYPE_NAMES: Readonly<Record<PropertyType, string>> = {
  text: 'Text',
  number: 'Number',
  checkbox: 'Checkbox',
  date: 'Date',
  datetime: 'Date and Time',
  list: 'List',
  select: 'Select',
  multiselect: 'Multi-select',
  other: 'Other',
};

/** How long a name may be, how much JSON one value may take, and how many a note may have. */
export const PROPERTY_LIMITS = { name: 64, value: 4096, count: 100 } as const;

/**
 * Penmoss's own frontmatter keys: never custom properties. `aliases` is not among them: it is
 * Obsidian's list of other names, kept as an ordinary list property.
 */
export const RESERVED_PROPERTY_NAMES: readonly string[] = [
  'id',
  'key',
  'title',
  'description',
  'created',
  'updated',
  'tags',
  'type',
  'ai-description',
];

/**
 * Why a name can't be a property's, as the apps say it (Android's are generated from these,
 * `PropertiesCore.kt`); `{name}` is the name.
 */
export const PROPERTY_NAME_PROBLEMS = {
  empty: 'A property needs a name.',
  padded: 'A property’s name can’t start or end with a space.',
  long: `A property’s name can be at most ${PROPERTY_LIMITS.name} characters.`,
  breaks: 'A property’s name can’t hold a line break or a slash.',
  reserved: '“{name}” is one of Penmoss’s own fields, not a property.',
  taken: 'This note already has a property called “{name}”.',
  count: `A note can have at most ${PROPERTY_LIMITS.count} properties.`,
} as const;

/** A problem's words with the name in them. */
export function propertyNameMessage(
  problem: keyof typeof PROPERTY_NAME_PROBLEMS,
  name: string,
): string {
  return PROPERTY_NAME_PROBLEMS[problem].replace('{name}', name);
}

const DATE = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;
const DATETIME =
  /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])T([01]\d|2[0-3]):[0-5]\d(:[0-5]\d(\.\d+)?)?(Z|[+-]([01]\d|2[0-3]):[0-5]\d)?$/;

/** Why a name can't be a property's, or null when it can. */
export function propertyNameProblem(name: string): string | null {
  const trimmed = name.trim();
  if (trimmed === '') return PROPERTY_NAME_PROBLEMS.empty;
  if (trimmed !== name) return PROPERTY_NAME_PROBLEMS.padded;
  if ([...name].length > PROPERTY_LIMITS.name) return PROPERTY_NAME_PROBLEMS.long;
  if (/[\r\n/]/.test(name)) return PROPERTY_NAME_PROBLEMS.breaks;
  if (RESERVED_PROPERTY_NAMES.includes(name.toLowerCase())) {
    return propertyNameMessage('reserved', name);
  }
  return null;
}

/** True when `value` is a property value: JSON, numbers finite, nothing else. */
export function isPropertyValue(value: unknown): value is PropertyValue {
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return true;
  if (typeof value === 'number') return Number.isFinite(value);
  if (Array.isArray(value)) return value.every(isPropertyValue);
  if (typeof value === 'object') {
    const proto: unknown = Object.getPrototypeOf(value);
    if (proto !== Object.prototype && proto !== null) return false;
    return Object.values(value as Record<string, unknown>).every(isPropertyValue);
  }
  return false;
}

/** Why a value can't be a property's, or null when it can. */
export function propertyValueProblem(value: unknown): string | null {
  if (!isPropertyValue(value))
    return 'A property’s value must be text, a number, true or false, a list or YAML.';
  if (new TextEncoder().encode(JSON.stringify(value)).length > PROPERTY_LIMITS.value) {
    return `A property’s value can take at most ${PROPERTY_LIMITS.value / 1024} kB.`;
  }
  return null;
}

/** Whether a type picks from the notebook's options (PEN-267): Select and Multi-select. */
export function isChoiceType(type: PropertyType | undefined): type is 'select' | 'multiselect' {
  return type === 'select' || type === 'multiselect';
}

/** Whether `value` can be shown as a property of `type`: empty always can. */
export function valueFitsType(type: SettablePropertyType, value: PropertyValue): boolean {
  if (value === null) return true;
  switch (type) {
    case 'text':
    case 'select':
      return typeof value === 'string';
    case 'number':
      return typeof value === 'number';
    case 'checkbox':
      return typeof value === 'boolean';
    case 'date':
      return typeof value === 'string' && DATE.test(value);
    case 'datetime':
      return typeof value === 'string' && DATETIME.test(value);
    case 'list':
    case 'multiselect':
      return Array.isArray(value) && value.every((item) => typeof item === 'string');
  }
}

/** The type a value reads as. An empty value is Text; a list of text (or nothing) is List. */
export function propertyType(value: PropertyValue): PropertyType {
  if (value === null) return 'text';
  if (typeof value === 'boolean') return 'checkbox';
  if (typeof value === 'number') return 'number';
  if (typeof value === 'string') {
    if (DATE.test(value)) return 'date';
    if (DATETIME.test(value)) return 'datetime';
    return 'text';
  }
  if (Array.isArray(value)) {
    return value.every((item) => typeof item === 'string') ? 'list' : 'other';
  }
  return 'other';
}

/**
 * A property's type: the notebook's schema's for its name when the value fits it (PEN-267), else
 * an empty one's given type, or the type its value reads as.
 */
export function propertyTypeOf(property: Property, schema?: PropertySchema): PropertyType {
  const given = schema?.[property.name]?.type;
  if (given && valueFitsType(given, property.value)) return given;
  return property.value === null && property.type ? property.type : propertyType(property.value);
}

/** A value as one line of text (a list's items joined; Other as JSON), for a type change. */
function asText(value: PropertyValue): string {
  if (value === null) return '';
  if (typeof value === 'string') return value;
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  if (Array.isArray(value)) return value.map((item) => asText(item as PropertyValue)).join(', ');
  return JSON.stringify(value);
}

/**
 * `value` as a value of type `to`, and whether nothing was lost: an empty value of the new
 * type when it can't be read as one (the apps ask before that happens).
 */
export function convertPropertyValue(
  value: PropertyValue,
  to: Exclude<PropertyType, 'other'>,
): { readonly value: PropertyValue; readonly lossless: boolean } {
  if (
    propertyType(value) === to ||
    (value !== null && isChoiceType(to) && valueFitsType(to, value))
  ) {
    return { value, lossless: true };
  }
  const text = asText(value).trim();
  const empty = text === '';
  switch (to) {
    case 'text':
    case 'select':
      return { value: empty ? null : text, lossless: !Array.isArray(value) || value.length <= 1 };
    case 'number': {
      const number = Number(text);
      return empty
        ? { value: null, lossless: true }
        : Number.isFinite(number)
          ? { value: number, lossless: true }
          : { value: null, lossless: false };
    }
    case 'checkbox':
      if (text === 'true' || text === 'false') return { value: text === 'true', lossless: true };
      return { value: false, lossless: empty };
    case 'date':
      if (DATE.test(text)) return { value: text, lossless: true };
      if (DATETIME.test(text)) return { value: text.slice(0, 10), lossless: false };
      return { value: null, lossless: empty };
    case 'datetime':
      if (DATETIME.test(text)) return { value: text, lossless: true };
      if (DATE.test(text)) return { value: `${text}T00:00`, lossless: true };
      return { value: null, lossless: empty };
    case 'list':
    case 'multiselect':
      if (Array.isArray(value))
        return { value: value.map((item) => asText(item as PropertyValue)), lossless: false };
      return { value: empty ? [] : [text], lossless: true };
  }
}

/**
 * What a person typed into a property's field, as a value of `type` (the apps' controls): text,
 * a number, `'true'` or `'false'`, a date or date and time as ISO 8601, or a list's items. An
 * empty field is an empty property (`null`). Undefined when it can't be one (`soon` as a Number).
 */
export function propertyFromInput(
  type: Exclude<PropertyType, 'other'>,
  input: string | readonly string[],
): PropertyValue | undefined {
  if (type === 'list' || type === 'multiselect') {
    const items = (typeof input === 'string' ? input.split(',') : input)
      .map((item) => item.trim())
      .filter((item) => item !== '');
    return [...new Set(items)];
  }
  if (typeof input !== 'string') return undefined;
  const text = input.trim();
  if (type === 'checkbox') return text === 'true';
  if (text === '') return null;
  switch (type) {
    case 'text':
    case 'select':
      return text;
    case 'number': {
      const number = Number(text);
      return Number.isFinite(number) ? number : undefined;
    }
    case 'date':
      return DATE.test(text) ? text : undefined;
    case 'datetime':
      return DATETIME.test(text) ? text : undefined;
  }
}

/**
 * Properties as a map, for agents: each name to its value, in order. Penmoss's own keys never
 * appear, as `readProperties` never returns them.
 */
export function propertiesObject(properties: readonly Property[]): Record<string, PropertyValue> {
  const out: Record<string, PropertyValue> = {};
  for (const { name, value } of properties) out[name] = value;
  return out;
}

/**
 * The colours an option can have (PEN-267, B6): the notebook badges' palette, by name. Each
 * client draws them from its own copy of the palette (`BADGE_PRESETS`, Android's `BadgeCore`).
 */
export const PROPERTY_OPTION_COLOURS = [
  'moss',
  'teal',
  'blue',
  'indigo',
  'violet',
  'rose',
  'red',
  'orange',
  'ochre',
  'slate',
] as const;

export type PropertyOptionColour = (typeof PROPERTY_OPTION_COLOURS)[number];

/** One of a Select's or Multi-select's options: its text and colour. */
export interface PropertyOption {
  readonly value: string;
  readonly colour: PropertyOptionColour;
}

/** What the notebook's schema says of one property name: its type and, for a choice, options. */
export interface PropertySchemaEntry {
  readonly type: SettablePropertyType;
  /** Select's and Multi-select's options, in order (boards and groups follow it). */
  readonly options?: readonly PropertyOption[];
}

/** The notebook's property schema (PEN-267, B6): each named property's type and options. */
export type PropertySchema = Readonly<Record<string, PropertySchemaEntry>>;

/** How long an option may be, and how many a property may have. */
export const PROPERTY_OPTION_LIMITS = { value: 120, count: 200 } as const;

/** An option's colour when it is made: the next in the palette after the options it joins. */
export function nextOptionColour(count: number): PropertyOptionColour {
  return PROPERTY_OPTION_COLOURS[count % PROPERTY_OPTION_COLOURS.length]!;
}

function isOptionColour(value: unknown): value is PropertyOptionColour {
  return (PROPERTY_OPTION_COLOURS as readonly unknown[]).includes(value);
}

/** An option's text as kept: trimmed, one line, at most the limit; null when none is left. */
export function cleanOptionValue(value: string): string | null {
  const text = value.replace(/[\r\n]+/g, ' ').trim();
  if (text === '') return null;
  return [...text].slice(0, PROPERTY_OPTION_LIMITS.value).join('');
}

/** The option among `options` with this text, matched without regard to case. */
export function findOption(
  options: readonly PropertyOption[],
  value: string,
): PropertyOption | undefined {
  const wanted = value.toLowerCase();
  return options.find((option) => option.value.toLowerCase() === wanted);
}

/** A schema entry as stored (any JSON), or null when it isn't one. Bad options are dropped. */
export function readSchemaEntry(value: unknown): PropertySchemaEntry | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null;
  const { type, options } = value as { type?: unknown; options?: unknown };
  if (!(PROPERTY_TYPES as readonly unknown[]).includes(type)) return null;
  const settable = type as SettablePropertyType;
  if (!isChoiceType(settable)) return { type: settable };
  const kept: PropertyOption[] = [];
  for (const each of Array.isArray(options) ? options : []) {
    if (typeof each !== 'object' || each === null) continue;
    const { value: text, colour } = each as { value?: unknown; colour?: unknown };
    const clean = typeof text === 'string' ? cleanOptionValue(text) : null;
    if (clean === null || findOption(kept, clean) || kept.length >= PROPERTY_OPTION_LIMITS.count) {
      continue;
    }
    kept.push({
      value: clean,
      colour: isOptionColour(colour) ? colour : nextOptionColour(kept.length),
    });
  }
  return { type: settable, options: kept };
}

/** The option texts a value holds: a Select's text, a Multi-select's items. */
export function optionValuesOf(value: PropertyValue): string[] {
  if (typeof value === 'string') return value.trim() === '' ? [] : [value];
  if (Array.isArray(value)) {
    return value.filter((item): item is string => typeof item === 'string' && item.trim() !== '');
  }
  return [];
}

/**
 * `entry` with each of `values` not yet an option added last, in the palette's next colour (a
 * value set in a note, by an agent, or found by an import becomes an option, B6). The same
 * entry when nothing is new.
 */
export function withOptions(
  entry: PropertySchemaEntry,
  values: readonly string[],
): PropertySchemaEntry {
  if (!isChoiceType(entry.type)) return entry;
  const options = [...(entry.options ?? [])];
  for (const value of values) {
    const clean = cleanOptionValue(value);
    if (clean === null || findOption(options, clean)) continue;
    if (options.length >= PROPERTY_OPTION_LIMITS.count) break;
    options.push({ value: clean, colour: nextOptionColour(options.length) });
  }
  return options.length === (entry.options ?? []).length ? entry : { ...entry, options };
}

/**
 * Edit Options… (PEN-267): what a note's value becomes when options were renamed
 * (`renames`: old text → new) or deleted (`deleted`). A Select's deleted value is cleared; a
 * Multi-select keeps its other items, once each. Undefined when the value doesn't change.
 */
export function remapOptions(
  value: PropertyValue,
  renames: Readonly<Record<string, string>>,
  deleted: ReadonlySet<string>,
): PropertyValue | undefined {
  const map = (item: string): string | null =>
    deleted.has(item) ? null : Object.hasOwn(renames, item) ? renames[item]! : item;
  if (typeof value === 'string') {
    const next = map(value);
    return next === value ? undefined : next;
  }
  if (Array.isArray(value) && value.every((item) => typeof item === 'string')) {
    const next = [...new Set(value.map((item) => map(item)).filter((item) => item !== null))];
    return next.length === value.length && next.every((item, i) => item === value[i])
      ? undefined
      : next;
  }
  return undefined;
}

/** One row of the Properties page (PEN-377): a property, its type, how many notes have it. */
export interface PropertyRow {
  readonly name: string;
  /** The schema's type, else the type most of its notes' values read as. */
  readonly type: PropertyType;
  readonly notes: number;
  /** A Select's or Multi-select's options, from the schema. */
  readonly options: readonly PropertyOption[];
}

/**
 * Every property the notes have, and each one only the schema names, by name (case aside): the
 * Properties page's list on the Mac, the web and Android, and `list_properties`.
 */
export function propertyRows(
  notes: Iterable<Readonly<Record<string, PropertyValue>>>,
  schema: PropertySchema = {},
): PropertyRow[] {
  const counts = new Map<string, { notes: number; types: Map<PropertyType, number> }>();
  for (const properties of notes) {
    for (const [name, value] of Object.entries(properties)) {
      let entry = counts.get(name);
      if (!entry) counts.set(name, (entry = { notes: 0, types: new Map() }));
      entry.notes += 1;
      const type = propertyTypeOf({ name, value }, schema);
      entry.types.set(type, (entry.types.get(type) ?? 0) + 1);
    }
  }
  for (const name of Object.keys(schema)) {
    if (!counts.has(name)) counts.set(name, { notes: 0, types: new Map() });
  }
  return [...counts]
    .map(([name, entry]): PropertyRow => {
      const given = schema[name]?.type;
      const most = [...entry.types].sort((a, b) => b[1] - a[1])[0]?.[0];
      return {
        name,
        type: given ?? most ?? 'text',
        notes: entry.notes,
        options: schema[name]?.options ?? [],
      };
    })
    .sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }));
}
