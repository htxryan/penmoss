/**
 * A note's custom properties (PEN-208, A1756): the frontmatter keys a note carries
 * besides Penmoss's own, Obsidian-style. A property is a name and a JSON value; its type is
 * read from the value, as Obsidian reads it (Text, Number, Checkbox, Date, Date and Time,
 * List), and any other YAML (a map, a list of maps) is kept exactly as Other.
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
export type PropertyType = 'text' | 'number' | 'checkbox' | 'date' | 'datetime' | 'list' | 'other';

/** Every type the apps can set, in the order their Type menus list them (Other is never set). */
export const PROPERTY_TYPES = ['text', 'number', 'checkbox', 'date', 'datetime', 'list'] as const;

/** The types' names, as the apps show them (Title Case). */
export const PROPERTY_TYPE_NAMES: Readonly<Record<PropertyType, string>> = {
  text: 'Text',
  number: 'Number',
  checkbox: 'Checkbox',
  date: 'Date',
  datetime: 'Date and Time',
  list: 'List',
  other: 'Other',
};

/** How long a name may be, how much JSON one value may take, and how many a note may have. */
export const PROPERTY_LIMITS = { name: 64, value: 4096, count: 100 } as const;

/**
 * Penmoss's own frontmatter keys: never custom properties. `aliases` is not among them: it is
 * Obsidian's list of other names, kept as an ordinary list property.
 */
const RESERVED_PROPERTY_NAMES: readonly string[] = [
  'id',
  'title',
  'description',
  'created',
  'updated',
  'tags',
  'type',
  'ai-description',
];

const DATE = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;
const DATETIME =
  /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])T([01]\d|2[0-3]):[0-5]\d(:[0-5]\d(\.\d+)?)?(Z|[+-]([01]\d|2[0-3]):[0-5]\d)?$/;

/** Why a name can't be a property's, or null when it can. */
export function propertyNameProblem(name: string): string | null {
  const trimmed = name.trim();
  if (trimmed === '') return 'A property needs a name.';
  if (trimmed !== name) return 'A property’s name can’t start or end with a space.';
  if ([...name].length > PROPERTY_LIMITS.name) {
    return `A property’s name can be at most ${PROPERTY_LIMITS.name} characters.`;
  }
  if (/[\r\n/]/.test(name)) return 'A property’s name can’t hold a line break or a slash.';
  if (RESERVED_PROPERTY_NAMES.includes(name.toLowerCase())) {
    return `“${name}” is one of Penmoss’s own fields, not a property.`;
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

/** A property's type: an empty one's given type, or the type its value reads as. */
export function propertyTypeOf(property: Property): PropertyType {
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
  if (propertyType(value) === to) return { value, lossless: true };
  const text = asText(value).trim();
  const empty = text === '';
  switch (to) {
    case 'text':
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
      if (Array.isArray(value))
        return { value: value.map((item) => asText(item as PropertyValue)), lossless: false };
      return { value: empty ? [] : [text], lossless: true };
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
