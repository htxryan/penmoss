/**
 * The values Bases' expressions work on (PEN-265, B7): JSON's (null, booleans, numbers, text,
 * lists and objects) and Obsidian's own (dates, durations, links, URLs, files, regular
 * expressions, and the display-only images, icons and HTML). Equality, ordering, truth and text
 * are decided here, once, for every client.
 */
import type { PropertyType, PropertyValue } from '../../properties';

/**
 * A note (or other file) as an expression sees it: `file.*`, its properties, and what it links
 * to. The query engine builds these from records; nothing here reads a document.
 */
export interface BaseFile {
  readonly id: string;
  /** Sequential note key (e.g. `PEN-342`), when assigned. */
  readonly key?: string;
  /** Its file name with the extension: `Dune.md`. */
  readonly name: string;
  /** From the notebook's root: `Reading/Dune.md`. */
  readonly path: string;
  /** Its folder's path, `''` at the top level. */
  readonly folder: string;
  /** Its extension without the dot: `md`, `base`. */
  readonly ext: string;
  /** Its size in bytes. */
  readonly size: number;
  /** When it was made and last changed, in epoch milliseconds. */
  readonly ctime: number;
  readonly mtime: number;
  /** Its tags without `#`, frontmatter and inline. */
  readonly tags: readonly string[];
  /** The paths (or, unresolved, the targets) of the notes it links to, frontmatter included. */
  readonly links: readonly string[];
  readonly embeds?: readonly string[];
  /** The paths of the notes linking to it, when the caller worked them out. */
  readonly backlinks?: readonly string[];
  readonly properties: Readonly<Record<string, PropertyValue>>;
  /** Each property's type, so a Date property's text reads as a date. */
  readonly propertyTypes?: Readonly<Record<string, PropertyType>>;
  /** Its first picture's `src`: Cards' "The Note's First Picture" (PEN-270), not a file fact. */
  readonly picture?: string;
}

export interface DateValue {
  readonly kind: 'date';
  /** Epoch milliseconds, read in local time as Obsidian does. */
  readonly ms: number;
  /** Whether it has a time of day (`2026-12-03 09:30`) or is a day (`2026-12-03`). */
  readonly time: boolean;
}

export interface DurationValue {
  readonly kind: 'duration';
  /** Whole months (a year is 12), added by the calendar. */
  readonly months: number;
  /** Everything else, in milliseconds. */
  readonly ms: number;
}

export interface LinkValue {
  readonly kind: 'link';
  /** What it points at: a path, a note's name, or a heading's `Note#Heading`. */
  readonly target: string;
  readonly display?: Value;
}

export interface UrlValue {
  readonly kind: 'url';
  readonly href: string;
  readonly display?: Value;
}

export interface FileValue {
  readonly kind: 'file';
  readonly file: BaseFile;
}

export interface RegExpValue {
  readonly kind: 'regexp';
  readonly source: string;
  readonly flags: string;
}

/** Display-only values: a picture, a Lucide icon, or HTML, which views draw and text says. */
interface DisplayValue {
  readonly kind: 'image' | 'icon' | 'html';
  readonly text: string;
}

export type Value =
  | null
  | boolean
  | number
  | string
  | readonly Value[]
  | ObjectValue
  | DateValue
  | DurationValue
  | LinkValue
  | UrlValue
  | FileValue
  | RegExpValue
  | DisplayValue;

/** A plain object (`file.properties`, an object property): a map, not one of the kinds above. */
export interface ObjectValue {
  readonly kind: 'object';
  readonly entries: Readonly<Record<string, Value>>;
}

/** What `isType` answers, and errors say. */
export type TypeName =
  | 'null'
  | 'boolean'
  | 'number'
  | 'string'
  | 'list'
  | 'object'
  | 'date'
  | 'duration'
  | 'link'
  | 'url'
  | 'file'
  | 'regexp'
  | 'image'
  | 'icon'
  | 'html';

export function typeOf(value: Value): TypeName {
  if (value === null) return 'null';
  if (typeof value === 'boolean') return 'boolean';
  if (typeof value === 'number') return 'number';
  if (typeof value === 'string') return 'string';
  if (Array.isArray(value)) return 'list';
  return (value as { kind: TypeName }).kind;
}

/** A type's name as a sentence says it. */
export const TYPE_WORDS: Readonly<Record<TypeName, string>> = {
  null: 'empty',
  boolean: 'a checkbox',
  number: 'a number',
  string: 'text',
  list: 'a list',
  object: 'an object',
  date: 'a date',
  duration: 'a duration',
  link: 'a link',
  url: 'a URL',
  file: 'a file',
  regexp: 'a regular expression',
  image: 'an image',
  icon: 'an icon',
  html: 'HTML',
};

export const isList = (value: Value): value is readonly Value[] => Array.isArray(value);
const isObject = (value: Value): value is ObjectValue => typeOf(value) === 'object';

export const date = (ms: number, time = true): DateValue => ({ kind: 'date', ms, time });
export const duration = (months: number, ms: number): DurationValue => ({
  kind: 'duration',
  // `+ 0` makes -0 a plain 0.
  months: months + 0,
  ms: ms + 0,
});
const objectValue = (entries: Record<string, Value>): ObjectValue => ({
  kind: 'object',
  entries,
});

/** An object from its pairs, a key such as `__proto__` kept as a key like any other. */
export function objectFrom(pairs: Iterable<readonly [string, Value]>): ObjectValue {
  const entries: Record<string, Value> = {};
  for (const [key, value] of pairs) {
    Object.defineProperty(entries, key, {
      value,
      enumerable: true,
      writable: true,
      configurable: true,
    });
  }
  return objectValue(entries);
}

/** A wikilink as frontmatter writes it: `[[Target]]`, `[[Target|Shown]]`. */
const WIKILINK = /^\[\[([^\]|]+?)(?:\|([^\]]*))?\]\]$/;
const URL_TEXT = /^[a-z][a-z0-9+.-]*:\/\/\S+$/i;

/**
 * A property's stored value as an expression sees it: a wikilink becomes a link, a URL a URL, a
 * Date property's text a date, and maps objects; lists of them likewise.
 */
export function fromProperty(value: PropertyValue, type?: PropertyType): Value {
  if (value === null || typeof value === 'boolean' || typeof value === 'number') return value;
  if (typeof value === 'string') {
    const link = WIKILINK.exec(value.trim());
    if (link) {
      return {
        kind: 'link',
        target: link[1]!.trim(),
        ...(link[2] !== undefined ? { display: link[2] } : {}),
      };
    }
    if (URL_TEXT.test(value.trim())) return { kind: 'url', href: value.trim() };
    if (type === 'date' || type === 'datetime') return parseDateText(value) ?? value;
    return value;
  }
  if (Array.isArray(value)) return value.map((item) => fromProperty(item as PropertyValue));
  return objectFrom(
    Object.entries(value as Record<string, PropertyValue>).map(([key, each]) => [
      key,
      fromProperty(each),
    ]),
  );
}

const DATE_TEXT =
  /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,3}))?)?(Z|[+-]\d{2}:?\d{2})?)?$/;

/**
 * Text as a date: `YYYY-MM-DD`, with a time (`HH:mm`, `HH:mm:ss`, after a space or a `T`), and
 * an offset or `Z` read as written; without one it is local time. Null for anything else.
 */
export function parseDateText(text: string): DateValue | null {
  const match = DATE_TEXT.exec(text.trim());
  if (!match) return null;
  const [, y, mo, d, h, mi, s, ms, zone] = match;
  const parts = [
    Number(y),
    Number(mo) - 1,
    Number(d),
    Number(h ?? 0),
    Number(mi ?? 0),
    Number(s ?? 0),
    Number((ms ?? '0').padEnd(3, '0')),
  ] as const;
  if (
    parts[1] > 11 ||
    parts[2] < 1 ||
    parts[2] > 31 ||
    parts[3] > 23 ||
    parts[4] > 59 ||
    parts[5] > 59
  ) {
    return null;
  }
  let at: number;
  if (zone) {
    const utc = Date.UTC(...parts);
    const offset =
      zone === 'Z'
        ? 0
        : (zone.startsWith('-') ? -1 : 1) *
          (Number(zone.slice(1, 3)) * 60 + Number(zone.slice(-2))) *
          60_000;
    at = utc - offset;
  } else {
    at = new Date(...parts).getTime();
  }
  // 2026-02-31 rolls into March: not a date.
  const check = new Date(at);
  if (!zone && check.getDate() !== parts[2]) return null;
  return date(at, h !== undefined);
}

/** JavaScript's truth, as Obsidian's `isTruthy` and `if` read it. */
export function isTruthy(value: Value): boolean {
  if (value === null) return false;
  if (typeof value === 'boolean') return value;
  if (typeof value === 'number') return value !== 0 && !Number.isNaN(value);
  if (typeof value === 'string') return value !== '';
  return true;
}

/** Whether a value is empty: null, `''`, `[]`, `{}`; never a number, date or checkbox. */
export function isEmptyValue(value: Value): boolean {
  if (value === null) return true;
  if (typeof value === 'string') return value.trim() === '';
  if (isList(value)) return value.length === 0;
  if (isObject(value)) return Object.keys(value.entries).length === 0;
  return false;
}

/** A link's target without a heading, alias or `.md`, lower case, to match a file by. */
function linkKey(target: string): string {
  return target.split('#')[0]!.trim().replace(/\.md$/i, '').toLowerCase();
}

/** Whether a link points at a file: by path (with or without `.md`) or by the note's name. */
export function linkMatches(target: string, file: BaseFile): boolean {
  const key = linkKey(target);
  const path = file.path.replace(/\.md$/i, '').toLowerCase();
  const base = file.name.replace(/\.[^.]+$/, '').toLowerCase();
  return key === path || key === base || key === file.path.toLowerCase();
}

/** Two values equal, as `==` decides: by value, a link and a file when it points at it. */
export function valuesEqual(a: Value, b: Value): boolean {
  if (a === b) return true;
  if (a === null || b === null) return false;
  const ta = typeOf(a);
  const tb = typeOf(b);
  if (ta === 'link' && tb === 'file')
    return linkMatches((a as LinkValue).target, (b as FileValue).file);
  if (ta === 'file' && tb === 'link')
    return linkMatches((b as LinkValue).target, (a as FileValue).file);
  if (ta === 'date' && tb === 'string') {
    const parsed = parseDateText(b as string);
    return parsed !== null && parsed.ms === (a as DateValue).ms;
  }
  if (ta === 'string' && tb === 'date') return valuesEqual(b, a);
  if (ta === 'link' && tb === 'string')
    return linkKey((a as LinkValue).target) === linkKey(b as string);
  if (ta === 'string' && tb === 'link') return valuesEqual(b, a);
  if (ta === 'url' && tb === 'string') return (a as UrlValue).href === b;
  if (ta === 'string' && tb === 'url') return (b as UrlValue).href === a;
  if (ta !== tb) return false;
  switch (ta) {
    case 'string':
    case 'boolean':
      return false;
    case 'number':
      return Number.isNaN(a) && Number.isNaN(b);
    case 'list': {
      const la = a as readonly Value[];
      const lb = b as readonly Value[];
      return la.length === lb.length && la.every((item, i) => valuesEqual(item, lb[i]!));
    }
    case 'object': {
      const ea = (a as ObjectValue).entries;
      const eb = (b as ObjectValue).entries;
      const keys = Object.keys(ea);
      return (
        keys.length === Object.keys(eb).length &&
        keys.every((key) => Object.hasOwn(eb, key) && valuesEqual(ea[key]!, eb[key]!))
      );
    }
    case 'date':
      return (a as DateValue).ms === (b as DateValue).ms;
    case 'duration':
      return (
        (a as DurationValue).months === (b as DurationValue).months &&
        (a as DurationValue).ms === (b as DurationValue).ms
      );
    case 'link':
      return linkKey((a as LinkValue).target) === linkKey((b as LinkValue).target);
    case 'url':
      return (a as UrlValue).href === (b as UrlValue).href;
    case 'file':
      return (a as FileValue).file.path === (b as FileValue).file.path;
    case 'regexp':
      return (
        (a as RegExpValue).source === (b as RegExpValue).source &&
        (a as RegExpValue).flags === (b as RegExpValue).flags
      );
    default:
      return (a as DisplayValue).text === (b as DisplayValue).text;
  }
}

/** A duration's length in milliseconds, a month taken as 30 days (to compare and sort only). */
function durationMs(value: DurationValue): number {
  return value.months * 30 * 86_400_000 + value.ms;
}

/**
 * How two values order for `<` and `>`: numbers, dates, durations and text with their own kind
 * (text by locale, numbers inside it numerically); a date and text that reads as one; null when
 * they don't compare (`<` is then false).
 */
export function compareValues(a: Value, b: Value): number | null {
  if (a === null || b === null) return null;
  const ta = typeOf(a);
  const tb = typeOf(b);
  if (ta === 'number' && tb === 'number') return (a as number) - (b as number);
  if (ta === 'date' && tb === 'date') return (a as DateValue).ms - (b as DateValue).ms;
  if (ta === 'date' && tb === 'string') {
    const other = parseDateText(b as string);
    return other ? (a as DateValue).ms - other.ms : null;
  }
  if (ta === 'string' && tb === 'date') {
    const back = compareValues(b, a);
    return back === null ? null : -back;
  }
  if (ta === 'duration' && tb === 'duration') {
    return durationMs(a as DurationValue) - durationMs(b as DurationValue);
  }
  if (ta === 'boolean' && tb === 'boolean') return Number(a) - Number(b);
  const text = (v: Value, t: TypeName) =>
    t === 'string' || t === 'link' || t === 'url' || t === 'file' ? toText(v) : null;
  const sa = text(a, ta);
  const sb = text(b, tb);
  if (sa !== null && sb !== null) return COLLATOR.compare(sa, sb);
  return null;
}

const COLLATOR = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });

/**
 * The order a sort puts values in: empty last whatever the direction, then by kind (checkboxes,
 * numbers, dates, durations, text and the rest by their text), then by `compareValues`.
 */
export function sortOrder(a: Value, b: Value): number {
  const ea = isEmptyValue(a);
  const eb = isEmptyValue(b);
  if (ea || eb) return ea === eb ? 0 : ea ? 1 : -1;
  const compared = compareValues(a, b);
  if (compared !== null) return Math.sign(compared);
  return COLLATOR.compare(toText(a), toText(b));
}

function pad(n: number, width = 2): string {
  return String(n).padStart(width, '0');
}

/** A date as Obsidian shows it by default: `2026-12-03`, or `2026-12-03 09:30` with a time. */
function dateText(value: DateValue): string {
  const d = new Date(value.ms);
  const day = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  if (!value.time) return day;
  const seconds = d.getSeconds() ? `:${pad(d.getSeconds())}` : '';
  return `${day} ${pad(d.getHours())}:${pad(d.getMinutes())}${seconds}`;
}

/** A duration said in words: `3 days`, `1 month 2 hours`, `0 seconds`. */
function durationText(value: DurationValue): string {
  const parts: string[] = [];
  const add = (n: number, unit: string) => {
    if (n) parts.push(`${n} ${unit}${Math.abs(n) === 1 ? '' : 's'}`);
  };
  add(Math.trunc(value.months / 12), 'year');
  add(value.months % 12, 'month');
  let rest = value.ms;
  const sign = rest < 0 ? -1 : 1;
  rest = Math.abs(rest);
  for (const [unit, size] of [
    ['day', 86_400_000],
    ['hour', 3_600_000],
    ['minute', 60_000],
    ['second', 1_000],
  ] as const) {
    add(sign * Math.floor(rest / size), unit);
    rest %= size;
  }
  return parts.length > 0 ? parts.join(' ') : '0 seconds';
}

/** A number as text: whole numbers plainly, others to at most 10 significant decimals. */
function numberText(n: number): string {
  if (Number.isInteger(n) || !Number.isFinite(n)) return String(n);
  return String(Number(n.toPrecision(12)));
}

/** A value as text: what `toString`, `+` with text, and a cell's plain text say. */
export function toText(value: Value): string {
  if (value === null) return '';
  if (typeof value === 'string') return value;
  if (typeof value === 'number') return numberText(value);
  if (typeof value === 'boolean') return value ? 'true' : 'false';
  if (isList(value)) return value.map(toText).join(', ');
  switch (typeOf(value)) {
    case 'object':
      return JSON.stringify(toJson(value));
    case 'date':
      return dateText(value as DateValue);
    case 'duration':
      return durationText(value as DurationValue);
    case 'link': {
      const link = value as LinkValue;
      return link.display !== undefined && link.display !== null
        ? toText(link.display)
        : link.target.split('#')[0]!.split('/').pop()!.replace(/\.md$/i, '');
    }
    case 'url': {
      const url = value as UrlValue;
      return url.display !== undefined && url.display !== null ? toText(url.display) : url.href;
    }
    case 'file':
      return (value as FileValue).file.name.replace(/\.md$/i, '');
    case 'regexp':
      return `/${(value as RegExpValue).source}/${(value as RegExpValue).flags}`;
    default:
      return (value as DisplayValue).text;
  }
}

/** A value as JSON: what an agent, the CLI and the `.base` YAML get. */
export function toJson(value: Value): PropertyValue {
  if (value === null || typeof value !== 'object') return value;
  if (isList(value)) return value.map(toJson);
  switch (typeOf(value)) {
    case 'object': {
      const out: Record<string, PropertyValue> = {};
      for (const [key, each] of Object.entries((value as ObjectValue).entries))
        out[key] = toJson(each);
      return out;
    }
    case 'date': {
      const d = value as DateValue;
      return d.time ? new Date(d.ms).toISOString() : dateText(d);
    }
    case 'link': {
      const link = value as LinkValue;
      const display =
        link.display !== undefined && link.display !== null ? `|${toText(link.display)}` : '';
      return `[[${link.target}${display}]]`;
    }
    case 'url':
      return (value as UrlValue).href;
    case 'file':
      return (value as FileValue).file.path;
    default:
      return toText(value);
  }
}
