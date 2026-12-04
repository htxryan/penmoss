/**
 * A column's summary (PEN-268, B14): Obsidian's built-in ones, or the base's own written over
 * `values`, the column's values in the rows shown.
 */
import { type BaseFile, type Evaluated, type Value, evaluateText } from './expr';
import { between } from './expr/dates';
import {
  type DateValue,
  date,
  isEmptyValue,
  parseDateText,
  typeOf,
  valuesEqual,
} from './expr/values';

/** Obsidian's built-in summaries, as their names are written in a `.base` file. */
export const BUILT_IN_SUMMARIES = [
  'Average',
  'Min',
  'Max',
  'Sum',
  'Range',
  'Median',
  'Stddev',
  'Earliest',
  'Latest',
  'Checked',
  'Unchecked',
  'Empty',
  'Filled',
  'Unique',
] as const;

export type BuiltInSummary = (typeof BUILT_IN_SUMMARIES)[number];

const numbers = (values: readonly Value[]) =>
  values.filter((v): v is number => typeof v === 'number' && Number.isFinite(v));

function dates(values: readonly Value[]): DateValue[] {
  const out: DateValue[] = [];
  for (const v of values) {
    if (typeOf(v) === 'date') out.push(v as DateValue);
    else if (typeof v === 'string') {
      const parsed = parseDateText(v);
      if (parsed) out.push(parsed);
    }
  }
  return out;
}

const sum = (ns: readonly number[]) => ns.reduce((a, b) => a + b, 0);

/** Rounds away floating-point dust (0.1 + 0.2), keeping 12 significant digits. */
const tidy = (n: number) => (Number.isFinite(n) ? Number(n.toPrecision(12)) : n);

function median(ns: readonly number[]): number | null {
  if (ns.length === 0) return null;
  const sorted = [...ns].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle]! : (sorted[middle - 1]! + sorted[middle]!) / 2;
}

/** A built-in summary over a column's values; null when it has nothing to summarise. */
export function builtInSummary(name: BuiltInSummary, values: readonly Value[]): Value {
  switch (name) {
    case 'Average': {
      const ns = numbers(values);
      return ns.length ? tidy(sum(ns) / ns.length) : null;
    }
    case 'Min': {
      const ns = numbers(values);
      return ns.length ? Math.min(...ns) : null;
    }
    case 'Max': {
      const ns = numbers(values);
      return ns.length ? Math.max(...ns) : null;
    }
    case 'Sum':
      return tidy(sum(numbers(values)));
    case 'Range': {
      const ns = numbers(values);
      if (ns.length) return tidy(Math.max(...ns) - Math.min(...ns));
      const ds = dates(values);
      if (!ds.length) return null;
      const ms = ds.map((d) => d.ms);
      const latest = ds[ms.indexOf(Math.max(...ms))]!;
      const earliest = ds[ms.indexOf(Math.min(...ms))]!;
      return between(latest, earliest);
    }
    case 'Median': {
      const m = median(numbers(values));
      return m === null ? null : tidy(m);
    }
    case 'Stddev': {
      // The population's standard deviation, over every number shown.
      const ns = numbers(values);
      if (!ns.length) return null;
      const mean = sum(ns) / ns.length;
      return tidy(Math.sqrt(sum(ns.map((n) => (n - mean) ** 2)) / ns.length));
    }
    case 'Earliest':
    case 'Latest': {
      const ds = dates(values);
      if (!ds.length) return null;
      const pick = name === 'Earliest' ? Math.min : Math.max;
      const ms = pick(...ds.map((d) => d.ms));
      const found = ds.find((d) => d.ms === ms)!;
      return date(found.ms, found.time);
    }
    case 'Checked':
      return values.filter((v) => v === true).length;
    case 'Unchecked':
      // A checkbox left empty is unchecked too.
      return values.filter((v) => v === false || v === null).length;
    case 'Empty':
      return values.filter(isEmptyValue).length;
    case 'Filled':
      return values.filter((v) => !isEmptyValue(v)).length;
    case 'Unique': {
      const seen: Value[] = [];
      for (const v of values) {
        if (!isEmptyValue(v) && !seen.some((s) => valuesEqual(s, v))) seen.push(v);
      }
      return seen.length;
    }
  }
}

/** A summary's built-in name as written, case aside (`average`, `AVERAGE`), or null. */
function builtInSummaryName(name: string): BuiltInSummary | null {
  const lower = name.trim().toLowerCase();
  return BUILT_IN_SUMMARIES.find((each) => each.toLowerCase() === lower) ?? null;
}

/**
 * A column's summary by name: the base's own (`summaries:` in the file) first, as it can
 * redefine a built-in one, else Obsidian's. An unknown name is a problem, never thrown.
 */
export function summarise(
  name: string,
  values: readonly Value[],
  own: Readonly<Record<string, string>>,
  context: { readonly this?: BaseFile | null; readonly now?: number } = {},
): Evaluated {
  if (Object.hasOwn(own, name)) {
    return evaluateText(own[name]!, { file: null, vars: { values }, ...context });
  }
  const builtIn = builtInSummaryName(name);
  if (builtIn) return { ok: true, value: builtInSummary(builtIn, values) };
  return {
    ok: false,
    error: { message: `There's no summary called “${name}”.`, start: 0, end: name.length },
  };
}
