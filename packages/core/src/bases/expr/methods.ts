/**
 * The functions Bases' expressions call on a value (PEN-265): every one Obsidian documents, by
 * type (any, date, string and URL, number, list, link, file, object, regular expression), plus
 * the global functions. Each reads its arguments through an `Invocation`, so `filter`, `map`,
 * `reduce` and `if` evaluate theirs only when and as often as they need.
 */
import { formatDate, parseDuration, relativeText, startOfDay, timeText } from './dates';
import {
  type BaseFile,
  type DateValue,
  type DurationValue,
  type FileValue,
  type LinkValue,
  type RegExpValue,
  type TypeName,
  type UrlValue,
  type Value,
  TYPE_WORDS,
  date,
  isEmptyValue,
  isList,
  isTruthy,
  linkMatches,
  parseDateText,
  sortOrder,
  toText,
  typeOf,
  valuesEqual,
} from './values';

/** What a function is handed: its arguments, read on demand, and a way to refuse. */
export interface Invocation {
  readonly name: string;
  /** How many arguments were written. */
  readonly count: number;
  /** Argument `i`, evaluated once. */
  value(i: number): Value;
  /** Argument `i`, evaluated afresh with these variables (`value`, `index`, `acc`). */
  lazy(i: number, vars: Readonly<Record<string, Value>>): Value;
  /** Stops with a problem, pointing at argument `i` when given, else at the call. */
  fail(message: string, arg?: number): never;
  /** The current time, in epoch milliseconds. */
  readonly now: number;
  /** Finds the file a link or path points at. */
  resolve(target: string): BaseFile | null;
}

/** The longest text a function may make (`repeat`, `join`): more is refused, not built. */
export const TEXT_MAX = 1_000_000;

const plural = (n: number) => (n === 1 ? 'argument' : 'arguments');

function arity(inv: Invocation, min: number, max = min): void {
  if (inv.count < min || inv.count > max) {
    const wanted =
      min === max ? `${min}` : max === Infinity ? `at least ${min}` : `${min} to ${max}`;
    inv.fail(
      `${inv.name}() takes ${wanted} ${plural(max === Infinity ? min : max)}, not ${inv.count}.`,
    );
  }
}

function want<T extends Value>(inv: Invocation, i: number, types: readonly TypeName[]): T {
  const value = inv.value(i);
  if (!types.includes(typeOf(value))) {
    inv.fail(
      `${inv.name}() needs ${types.map((t) => TYPE_WORDS[t]).join(' or ')} here, not ${TYPE_WORDS[typeOf(value)]}.`,
      i,
    );
  }
  return value as T;
}

const text = (inv: Invocation, i: number) => want<string>(inv, i, ['string']);
const num = (inv: Invocation, i: number) => want<number>(inv, i, ['number']);
const optionalNum = (inv: Invocation, i: number) =>
  i < inv.count && inv.value(i) !== null ? num(inv, i) : undefined;

function capped(inv: Invocation, out: string): string {
  if (out.length > TEXT_MAX) inv.fail(`${inv.name}() would make text too long to keep.`);
  return out;
}

function toRegExp(inv: Invocation, value: RegExpValue, i?: number): RegExp {
  try {
    return new RegExp(value.source, value.flags);
  } catch {
    return inv.fail(`/${value.source}/ isn't a regular expression that can be read.`, i);
  }
}

/** A path or link target and a file's: equal by path, or by name when one has no folder. */
function sameTarget(a: string, b: string): boolean {
  const key = (s: string) =>
    s
      .split('#')[0]!
      .split('|')[0]!
      .replace(/^\[\[|\]\]$/g, '')
      .trim()
      .replace(/\.md$/i, '')
      .toLowerCase();
  const ka = key(a);
  const kb = key(b);
  if (ka === kb) return true;
  const base = (s: string) => s.split('/').pop()!;
  return (!ka.includes('/') || !kb.includes('/')) && base(ka) === base(kb);
}

function fileLinksTo(file: BaseFile, other: Value): boolean {
  switch (typeOf(other)) {
    case 'file':
      return file.links.some((l) => linkMatches(l, (other as FileValue).file));
    case 'link':
      return file.links.some((l) => sameTarget(l, (other as LinkValue).target));
    case 'string':
      return file.links.some((l) => sameTarget(l, other as string));
    default:
      return false;
  }
}

type Method = (receiver: never, inv: Invocation) => Value;

const ANY: Readonly<Record<string, Method>> = {
  isTruthy: (v: Value, inv) => (arity(inv, 0), isTruthy(v)),
  isType: (v: Value, inv) => {
    arity(inv, 1);
    const name = text(inv, 0).toLowerCase();
    const type = typeOf(v);
    return (
      name === type ||
      (name === 'boolean' && type === 'boolean') ||
      (name === 'array' && type === 'list')
    );
  },
  toString: (v: Value, inv: Invocation) => (arity(inv, 0), toText(v)),
  isEmpty: (v: Value, inv) => (arity(inv, 0), isEmptyValue(v)),
};

const DATE: Readonly<Record<string, Method>> = {
  date: (d: DateValue, inv) => (arity(inv, 0), startOfDay(d)),
  format: (d: DateValue, inv) => (arity(inv, 1), formatDate(d, text(inv, 0))),
  time: (d: DateValue, inv) => (arity(inv, 0), timeText(d)),
  relative: (d: DateValue, inv) => (arity(inv, 0), relativeText(d, inv.now)),
};

function stringContains(s: string, inv: Invocation, every: boolean): boolean {
  arity(inv, 1, Infinity);
  const wanted = Array.from({ length: inv.count }, (_, i) => text(inv, i));
  return every ? wanted.every((w) => s.includes(w)) : wanted.some((w) => s.includes(w));
}

const STRING: Readonly<Record<string, Method>> = {
  contains: (s: string, inv) => (arity(inv, 1), s.includes(text(inv, 0))),
  containsAll: (s: string, inv) => stringContains(s, inv, true),
  containsAny: (s: string, inv) => stringContains(s, inv, false),
  endsWith: (s: string, inv) => (arity(inv, 1), s.endsWith(text(inv, 0))),
  startsWith: (s: string, inv) => (arity(inv, 1), s.startsWith(text(inv, 0))),
  lower: (s: string, inv) => (arity(inv, 0), s.toLowerCase()),
  replace: (s: string, inv) => {
    arity(inv, 2);
    const pattern = want<string | RegExpValue>(inv, 0, ['string', 'regexp']);
    const replacement = text(inv, 1);
    const out =
      typeof pattern === 'string'
        ? s.split(pattern).join(replacement)
        : s.replace(toRegExp(inv, pattern, 0), replacement);
    return capped(inv, out);
  },
  repeat: (s: string, inv) => {
    arity(inv, 1);
    const count = num(inv, 0);
    if (!Number.isInteger(count) || count < 0)
      inv.fail('repeat() needs a whole number, 0 or more.', 0);
    if (s.length * count > TEXT_MAX) inv.fail('repeat() would make text too long to keep.');
    return s.repeat(count);
  },
  reverse: (s: string, inv) => (arity(inv, 0), [...s].reverse().join('')),
  slice: (s: string, inv) => (arity(inv, 1, 2), s.slice(num(inv, 0), optionalNum(inv, 1))),
  split: (s: string, inv) => {
    arity(inv, 1, 2);
    const separator = want<string | RegExpValue>(inv, 0, ['string', 'regexp']);
    const limit = optionalNum(inv, 1);
    const parts =
      typeof separator === 'string' ? s.split(separator) : s.split(toRegExp(inv, separator, 0));
    return limit === undefined ? parts : parts.slice(0, Math.max(0, limit));
  },
  title: (s: string, inv) => (
    arity(inv, 0),
    s.replace(/(^|\s)(\S)/gu, (_, space: string, c: string) => space + c.toUpperCase())
  ),
  trim: (s: string, inv) => (arity(inv, 0), s.trim()),
};

const NUMBER: Readonly<Record<string, Method>> = {
  abs: (n: number, inv) => (arity(inv, 0), Math.abs(n)),
  ceil: (n: number, inv) => (arity(inv, 0), Math.ceil(n)),
  floor: (n: number, inv) => (arity(inv, 0), Math.floor(n)),
  round: (n: number, inv) => {
    arity(inv, 0, 1);
    const digits = optionalNum(inv, 0) ?? 0;
    if (!Number.isInteger(digits) || digits < 0 || digits > 100) {
      inv.fail('round() needs a whole number of decimal places.', 0);
    }
    if (!Number.isFinite(n)) return n;
    // Through the exponent, so 1.005 rounds to 1.01 as written, not as stored.
    return Number(`${Math.round(Number(`${n}e${digits}`))}e-${digits}`);
  },
  toFixed: (n: number, inv) => {
    arity(inv, 1);
    const digits = num(inv, 0);
    if (!Number.isInteger(digits) || digits < 0 || digits > 100) {
      inv.fail('toFixed() needs a whole number of decimal places, 0 to 100.', 0);
    }
    return n.toFixed(digits);
  },
};

function listContains(list: readonly Value[], inv: Invocation, every: boolean): boolean {
  arity(inv, 1, Infinity);
  const wanted = Array.from({ length: inv.count }, (_, i) => inv.value(i));
  const has = (w: Value) => list.some((item) => valuesEqual(item, w));
  return every ? wanted.every(has) : wanted.some(has);
}

const LIST: Readonly<Record<string, Method>> = {
  contains: (l: readonly Value[], inv) => (
    arity(inv, 1),
    l.some((item) => valuesEqual(item, inv.value(0)))
  ),
  containsAll: (l: readonly Value[], inv) => listContains(l, inv, true),
  containsAny: (l: readonly Value[], inv) => listContains(l, inv, false),
  filter: (l: readonly Value[], inv) => {
    arity(inv, 1);
    return l.filter((value, index) => isTruthy(inv.lazy(0, { value, index })));
  },
  map: (l: readonly Value[], inv) => {
    arity(inv, 1);
    return l.map((value, index) => inv.lazy(0, { value, index }));
  },
  reduce: (l: readonly Value[], inv) => {
    arity(inv, 2);
    let acc = inv.value(1);
    l.forEach((value, index) => {
      acc = inv.lazy(0, { value, index, acc });
    });
    return acc;
  },
  flat: (l: readonly Value[], inv) => (
    arity(inv, 0),
    l.flatMap((item) => (isList(item) ? item : [item]))
  ),
  join: (l: readonly Value[], inv) => {
    arity(inv, 0, 1);
    const separator = inv.count > 0 ? text(inv, 0) : ',';
    return capped(inv, l.map(toText).join(separator));
  },
  reverse: (l: readonly Value[], inv) => (arity(inv, 0), [...l].reverse()),
  slice: (l: readonly Value[], inv) => (
    arity(inv, 1, 2),
    l.slice(num(inv, 0), optionalNum(inv, 1))
  ),
  sort: (l: readonly Value[], inv) => (arity(inv, 0), [...l].sort(sortOrder)),
  unique: (l: readonly Value[], inv) => {
    arity(inv, 0);
    const out: Value[] = [];
    for (const item of l) if (!out.some((seen) => valuesEqual(seen, item))) out.push(item);
    return out;
  },
  mean: (l: readonly Value[], inv) => {
    arity(inv, 0);
    const numbers = l.filter(
      (item): item is number => typeof item === 'number' && !Number.isNaN(item),
    );
    return numbers.length === 0 ? null : numbers.reduce((a, b) => a + b, 0) / numbers.length;
  },
};

const LINK: Readonly<Record<string, Method>> = {
  asFile: (l: LinkValue, inv) => {
    arity(inv, 0);
    const file = inv.resolve(l.target);
    return file ? { kind: 'file', file } : null;
  },
  linksTo: (l: LinkValue, inv) => {
    arity(inv, 1);
    const file = inv.resolve(l.target);
    return file !== null && fileLinksTo(file, inv.value(0));
  },
};

const FILE: Readonly<Record<string, Method>> = {
  asLink: (f: FileValue, inv) => {
    arity(inv, 0, 1);
    const display = inv.count > 0 ? inv.value(0) : null;
    return { kind: 'link', target: f.file.path, ...(display !== null ? { display } : {}) };
  },
  hasLink: (f: FileValue, inv) => (arity(inv, 1), fileLinksTo(f.file, inv.value(0))),
  hasProperty: (f: FileValue, inv) => (
    arity(inv, 1),
    Object.hasOwn(f.file.properties, text(inv, 0))
  ),
  hasTag: (f: FileValue, inv) => {
    arity(inv, 1, Infinity);
    const tags = f.file.tags.map((t) => t.replace(/^#/, '').toLowerCase());
    return Array.from({ length: inv.count }, (_, i) =>
      text(inv, i).replace(/^#/, '').toLowerCase(),
    ).some((wanted) => tags.some((t) => t === wanted || t.startsWith(`${wanted}/`)));
  },
  inFolder: (f: FileValue, inv) => {
    arity(inv, 1);
    const folder = text(inv, 0)
      .trim()
      .replace(/^\/+|\/+$/g, '');
    const own = f.file.folder.replace(/^\/+|\/+$/g, '');
    return folder === '' || own === folder || own.startsWith(`${folder}/`);
  },
};

const OBJECT: Readonly<Record<string, Method>> = {
  keys: (o: { entries: Record<string, Value> }, inv) => (arity(inv, 0), Object.keys(o.entries)),
  values: (o: { entries: Record<string, Value> }, inv) => (arity(inv, 0), Object.values(o.entries)),
};

const REGEXP: Readonly<Record<string, Method>> = {
  matches: (r: RegExpValue, inv) => {
    arity(inv, 1);
    const re = toRegExp(inv, r);
    re.lastIndex = 0;
    return re.test(text(inv, 0));
  },
};

const BY_TYPE: Partial<Record<TypeName, Readonly<Record<string, Method>>>> = {
  date: DATE,
  string: STRING,
  number: NUMBER,
  list: LIST,
  link: LINK,
  file: FILE,
  object: OBJECT,
  regexp: REGEXP,
};

/**
 * Calls a function on a value: its type's, then any value's. On an empty value every function
 * gives empty back, except `isEmpty` (true), `isTruthy` (false), `isType` and `toString`.
 * Undefined when the type has no such function.
 */
export function callMethod(receiver: Value, name: string, inv: Invocation): Value | undefined {
  const type = typeOf(receiver);
  if (receiver === null) {
    const any = own(ANY, name);
    return any ? any(receiver as never, inv) : null;
  }
  // A URL has every text function, on its address.
  if (type === 'url') {
    const fn = own(STRING, name);
    if (fn) return fn((receiver as UrlValue).href as never, inv);
  }
  const table = BY_TYPE[type];
  const fn = (table && own(table, name)) ?? own(ANY, name);
  return fn ? fn(receiver as never, inv) : undefined;
}

/** A table's own entry: never one of Object's (`constructor`, `__proto__`). */
export function own<T>(table: Readonly<Record<string, T>>, name: string): T | undefined {
  return Object.hasOwn(table, name) ? table[name] : undefined;
}

/** Whether a type has a function by this name, for "Unknown function" problems. */
export function methodNames(type: TypeName): readonly string[] {
  return [
    ...Object.keys(BY_TYPE[type] ?? {}),
    ...(type === 'url' ? Object.keys(STRING) : []),
    ...Object.keys(ANY),
  ];
}

const HTML_ESCAPES: Readonly<Record<string, string>> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
};

function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => HTML_ESCAPES[c]!);
}

const URL_TEXT = /^[a-z][a-z0-9+.-]*:\/\/\S+$/i;
const WIKILINK = /^\[\[([^\]|]+?)(?:\|([^\]]*))?\]\]$/;

function pathOf(inv: Invocation, i: number): string {
  const value = want<string | FileValue | UrlValue | LinkValue>(inv, i, [
    'string',
    'file',
    'url',
    'link',
  ]);
  switch (typeOf(value)) {
    case 'file':
      return (value as FileValue).file.path;
    case 'url':
      return (value as UrlValue).href;
    case 'link':
      return (value as LinkValue).target;
    default:
      return value as string;
  }
}

function numbersOf(inv: Invocation): number[] {
  const out: number[] = [];
  for (let i = 0; i < inv.count; i += 1) {
    const value = inv.value(i);
    for (const item of isList(value) ? value : [value]) {
      if (item === null) continue;
      if (typeof item !== 'number') {
        inv.fail(`${inv.name}() needs numbers, not ${TYPE_WORDS[typeOf(item)]}.`, i);
      }
      out.push(item);
    }
  }
  return out;
}

type Global = (inv: Invocation) => Value;

/** The global functions, called without a value before them. `if` is the evaluator's own. */
export const GLOBALS: Readonly<Record<string, Global>> = {
  escapeHTML: (inv) => (arity(inv, 1), escapeHtml(text(inv, 0))),
  date: (inv) => {
    arity(inv, 1);
    const value = want<string | number | DateValue>(inv, 0, ['string', 'number', 'date']);
    if (typeof value === 'number') return date(value);
    if (typeof value !== 'string') return value;
    return (
      parseDateText(value) ??
      inv.fail(`“${value}” isn't a date. Write it as YYYY-MM-DD HH:mm:ss.`, 0)
    );
  },
  duration: (inv) => {
    arity(inv, 1);
    const value = want<string | DurationValue>(inv, 0, ['string', 'duration']);
    if (typeof value !== 'string') return value;
    return (
      parseDuration(value) ?? inv.fail(`“${value}” isn't a duration, such as "1d" or "2 hours".`, 0)
    );
  },
  file: (inv) => {
    arity(inv, 1);
    const value = inv.value(0);
    if (typeOf(value) === 'file') return value;
    const file = inv.resolve(pathOf(inv, 0));
    return file ? { kind: 'file', file } : null;
  },
  html: (inv) => (arity(inv, 1), { kind: 'html', text: text(inv, 0) }),
  image: (inv) => (arity(inv, 1), { kind: 'image', text: pathOf(inv, 0) }),
  icon: (inv) => (arity(inv, 1), { kind: 'icon', text: text(inv, 0) }),
  link: (inv) => {
    arity(inv, 1, 2);
    const display = inv.count > 1 ? inv.value(1) : null;
    const shown = display !== null ? { display } : {};
    const value = inv.value(0);
    if (typeOf(value) === 'file')
      return { kind: 'link', target: (value as FileValue).file.path, ...shown };
    if (typeOf(value) === 'link') return { ...(value as LinkValue), ...shown };
    if (typeOf(value) === 'url') return { ...(value as UrlValue), ...shown };
    const path = text(inv, 0).trim();
    if (URL_TEXT.test(path)) return { kind: 'url', href: path, ...shown };
    const wiki = WIKILINK.exec(path);
    if (wiki) {
      const alias = wiki[2] !== undefined ? { display: wiki[2] } : {};
      return { kind: 'link', target: wiki[1]!.trim(), ...alias, ...shown };
    }
    return { kind: 'link', target: path, ...shown };
  },
  list: (inv) => {
    arity(inv, 1);
    const value = inv.value(0);
    if (value === null) return [];
    return isList(value) ? value : [value];
  },
  max: (inv) => {
    arity(inv, 1, Infinity);
    const numbers = numbersOf(inv);
    return numbers.length === 0 ? null : Math.max(...numbers);
  },
  min: (inv) => {
    arity(inv, 1, Infinity);
    const numbers = numbersOf(inv);
    return numbers.length === 0 ? null : Math.min(...numbers);
  },
  now: (inv) => (arity(inv, 0), date(inv.now)),
  today: (inv) => (arity(inv, 0), startOfDay(date(inv.now))),
  number: (inv) => {
    arity(inv, 1);
    const value = inv.value(0);
    switch (typeOf(value)) {
      case 'number':
        return value;
      case 'boolean':
        return value ? 1 : 0;
      case 'date':
        return (value as DateValue).ms;
      case 'duration':
        return (value as DurationValue).months * 30 * 86_400_000 + (value as DurationValue).ms;
      case 'string': {
        const trimmed = (value as string).trim();
        const n = Number(trimmed);
        if (trimmed === '' || Number.isNaN(n)) inv.fail(`“${value as string}” isn't a number.`, 0);
        return n;
      }
      case 'null':
        return null;
      default:
        return inv.fail(`number() can't make a number from ${TYPE_WORDS[typeOf(value)]}.`, 0);
    }
  },
  random: (inv) => (arity(inv, 0), Math.random()),
};
