/**
 * The query engine (PEN-268, B4, B8, B11, B15): a base and the notebook's notes in, one view's
 * rows, groups and summaries out. The base's filter and the view's are joined with And; the
 * view's sorts apply in order, then its limit, then its grouping and group order; each column's
 * summary runs over the rows shown, and over each group's. The same function runs on the Mac's
 * engine host, in the browser app, on Android's engine page and in the CLI and MCP.
 *
 * Nothing throws out: a filter that can't be read matches nothing, a formula's problem marks its
 * cells, and every problem is listed once in `problems`, with where it is in its text.
 */
import type { BaseDefinition, BaseFilter, BaseView } from './definition';
import {
  type BaseFile,
  type EvalContext,
  type Evaluated,
  type ExprError,
  type TypeName,
  type Value,
  evaluateProperty,
  evaluateText,
  fromProperty,
  isEmptyValue,
  isTruthy,
  sortOrder,
  toJson,
  toText,
  typeOf,
  valuesEqual,
} from './expr';
import type { PropertyValue } from '../properties';
import { summarise } from './summaries';

export interface BaseQuery {
  readonly base: BaseDefinition;
  /** The view, by its name or id; the first view when absent or not found. */
  readonly view?: string;
  /** Every note the base may show (Trash and other bases left out by the caller). */
  readonly files: readonly BaseFile[];
  /** What `this` is: the base's own file, or the note it is seen beside. */
  readonly this?: BaseFile | null;
  /** The time `now()` says; the clock's when absent. */
  readonly now?: number;
  /** Finds a link's file; by default, among `files` by path or name. */
  readonly resolve?: (target: string) => BaseFile | null;
  /**
   * Each Select's options in order, by property name (the notebook's schema): sorting and
   * grouping by a Select follow its options' order, as the app lists them (PEN-269).
   */
  readonly options?: Readonly<Record<string, readonly string[]>>;
}

interface QueryColumn {
  /** As the view's `order` writes it: `file.name`, `status`, `formula.age`. */
  readonly id: string;
  /** Its `displayName`, or a name made from its id. */
  readonly label: string;
}

interface QueryRow {
  readonly id: string;
  readonly file: BaseFile;
  /** Each column's value, by its id. */
  readonly values: Readonly<Record<string, Value>>;
  /** A column whose formula failed for this note, and why. */
  readonly errors?: Readonly<Record<string, string>>;
}

interface SummaryCell {
  /** The summary's name, as the view gives it: `Average`, or one of the base's own. */
  readonly name: string;
  readonly value: Value;
  readonly error?: string;
}

interface QueryGroup {
  /** The value its rows share; null for the notes with none. */
  readonly key: Value;
  readonly label: string;
  readonly rows: readonly QueryRow[];
  readonly summaries: Readonly<Record<string, SummaryCell>>;
}

type ProblemPlace = 'filter' | 'view filter' | 'formula' | 'sort' | 'group' | 'summary';

interface QueryProblem extends ExprError {
  readonly where: ProblemPlace;
  /** The expression, formula or summary the problem is in, as written. */
  readonly text: string;
  /** The formula's, sort's, group's or summary's name, when it has one. */
  readonly name?: string;
}

export interface QueryResult {
  readonly view: BaseView;
  readonly columns: readonly QueryColumn[];
  /** The rows shown, in order: sorted, then cut to the view's limit. */
  readonly rows: readonly QueryRow[];
  /** The groups, in order, when the view groups; null otherwise. */
  readonly groups: readonly QueryGroup[] | null;
  /** Each summarised column's summary over every row shown. */
  readonly summaries: Readonly<Record<string, SummaryCell>>;
  /** How many notes matched, before the limit. */
  readonly total: number;
  readonly problems: readonly QueryProblem[];
}

/** A property id with its kind written out: `status` and `note.status` are one property. */
export function canonicalProperty(id: string): string {
  return id.startsWith('file.') || id.startsWith('formula.') || id.startsWith('note.')
    ? id
    : `note.${id}`;
}

const FILE_LABELS: Readonly<Record<string, string>> = {
  'file.name': 'Name',
  'file.basename': 'Name',
  'file.key': 'Key',
  'file.path': 'Path',
  'file.folder': 'Folder',
  'file.ext': 'Extension',
  'file.size': 'Size',
  'file.ctime': 'Created',
  'file.mtime': 'Modified',
  'file.tags': 'Tags',
  'file.links': 'Links',
  'file.backlinks': 'Backlinks',
  'file.embeds': 'Embeds',
};

/** A column's name: its `displayName` in the base's properties, else one made from its id. */
export function propertyLabel(base: BaseDefinition, id: string): string {
  const canonical = canonicalProperty(id);
  const bare = canonical.startsWith('note.') ? canonical.slice(5) : null;
  for (const key of [id, canonical, bare]) {
    if (key === null || !Object.hasOwn(base.properties, key)) continue;
    const shown = base.properties[key]!['displayName'];
    if (typeof shown === 'string' && shown.trim() !== '') return shown;
  }
  if (Object.hasOwn(FILE_LABELS, canonical)) return FILE_LABELS[canonical]!;
  return canonical.slice(canonical.indexOf('.') + 1);
}

/** A view by name or id; the first when there is none such. */
function findView(base: BaseDefinition, view?: string): BaseView | null {
  if (base.views.length === 0) return null;
  if (view === undefined) return base.views[0]!;
  return (
    base.views.find((v) => v.name === view) ??
    base.views.find((v) => v.id === view) ??
    base.views.find((v) => v.name.toLowerCase() === view.toLowerCase()) ??
    base.views[0]!
  );
}

/**
 * Finds a file by path (with or without `.md`) or by name, as wikilinks find notes. The files are
 * read the first time one is asked for: most bases follow no link, and reading 50,000 names for
 * them took half of a query.
 */
function fileResolver(files: readonly BaseFile[]): (target: string) => BaseFile | null {
  let find: ((target: string) => BaseFile | null) | null = null;
  return (target) => (find ??= resolverOf(files))(target);
}

function resolverOf(files: readonly BaseFile[]): (target: string) => BaseFile | null {
  const byPath = new Map<string, BaseFile>();
  const byName = new Map<string, BaseFile>();
  const byKey = new Map<string, BaseFile>();
  for (const file of files) {
    byPath.set(file.path.toLowerCase(), file);
    byPath.set(file.path.replace(/\.md$/i, '').toLowerCase(), file);
    if (file.key && !byKey.has(file.key.toLowerCase())) {
      byKey.set(file.key.toLowerCase(), file);
    }
    const name = file.name.replace(/\.md$/i, '').toLowerCase();
    // The shortest path wins a name two notes share, as Obsidian resolves it.
    const known = byName.get(name);
    if (!known || known.path.length > file.path.length) byName.set(name, file);
  }
  return (target) => {
    const key = target.split('#')[0]!.split('|')[0]!.trim().toLowerCase();
    if (key === '') return null;
    return byPath.get(key) ?? byKey.get(key) ?? byName.get(key.replace(/\.md$/i, '')) ?? null;
  };
}

/** Collects problems, each once: the same failure on 5,000 notes is one line. */
class Problems {
  readonly list: QueryProblem[] = [];
  private readonly seen = new Set<string>();

  add(where: ProblemPlace, text: string, error: ExprError, name?: string): void {
    const key = `${where}\u0000${name ?? ''}\u0000${text}\u0000${error.message}`;
    if (this.seen.has(key)) return;
    this.seen.add(key);
    this.list.push({ where, text, ...(name !== undefined ? { name } : {}), ...error });
  }
}

/** One note's evaluation: its formulas worked out once, its properties read once. */
class RowContext {
  readonly ctx: EvalContext;
  private readonly values = new Map<string, Evaluated>();

  constructor(
    readonly file: BaseFile,
    shared: Omit<EvalContext, 'file' | 'formulaCache'>,
  ) {
    this.ctx = { ...shared, file, formulaCache: new Map() };
  }

  property(id: string): Evaluated {
    const canonical = canonicalProperty(id);
    let known = this.values.get(canonical);
    if (!known) {
      known = evaluateProperty(canonical, this.ctx);
      this.values.set(canonical, known);
    }
    return known;
  }
}

function matches(
  filter: BaseFilter | undefined,
  row: RowContext,
  where: ProblemPlace,
  problems: Problems,
): boolean {
  if (filter === undefined) return true;
  if (typeof filter === 'string') {
    if (filter.trim() === '') return true;
    const result = evaluateText(filter, row.ctx);
    if (!result.ok) {
      problems.add(where, filter, result.error);
      return false;
    }
    return isTruthy(result.value);
  }
  if ('and' in filter) return filter.and.every((each) => matches(each, row, where, problems));
  if ('or' in filter) {
    // An empty Any group asks nothing of a note.
    return filter.or.length === 0 || filter.or.some((each) => matches(each, row, where, problems));
  }
  if ('not' in filter) return !filter.not.some((each) => matches(each, row, where, problems));
  // A filter written as `filters: {}`, as Obsidian writes an empty one.
  return true;
}

/** A property's value for a row; a problem marks the cell and is listed once. */
function valueOf(row: RowContext, id: string, where: ProblemPlace, problems: Problems): Value {
  const result = row.property(id);
  if (result.ok) return result.value;
  const canonical = canonicalProperty(id);
  if (canonical.startsWith('formula.')) {
    const name = canonical.slice('formula.'.length);
    problems.add('formula', formulaText(row.ctx, name), result.error, name);
  } else {
    problems.add(where, id, result.error);
  }
  return null;
}

function formulaText(ctx: EvalContext, name: string): string {
  return ctx.formulas && Object.hasOwn(ctx.formulas, name)
    ? ctx.formulas[name]!
    : `formula.${name}`;
}

/** A Select's options' order: a value's place, or undefined when it isn't one of them. */
type OptionRank = (id: string, value: Value) => number | undefined;

function optionRank(options: BaseQuery['options']): OptionRank {
  const places = new Map<string, Map<string, number>>();
  for (const [name, list] of Object.entries(options ?? {})) {
    places.set(`note.${name}`, new Map(list.map((each, index) => [each, index] as const)));
  }
  return (id, value) =>
    typeof value === 'string' ? places.get(canonicalProperty(id))?.get(value) : undefined;
}

/** Two values' order: by their options' order when both are options, else as values sort. */
function orderOf(id: string, va: Value, vb: Value, rank: OptionRank): number {
  const ra = rank(id, va);
  const rb = rank(id, vb);
  if (ra !== undefined && rb !== undefined) return ra - rb;
  if (ra !== undefined && !isEmptyValue(vb)) return -1;
  if (rb !== undefined && !isEmptyValue(va)) return 1;
  return sortOrder(va, vb);
}

function compareRows(
  a: RowContext,
  b: RowContext,
  sorts: readonly { id: string; desc: boolean }[],
  problems: Problems,
  rank: OptionRank,
): number {
  for (const sort of sorts) {
    const va = valueOf(a, sort.id, 'sort', problems);
    const vb = valueOf(b, sort.id, 'sort', problems);
    let order = orderOf(sort.id, va, vb, rank);
    // Empty values stay last whichever way a sort runs.
    if (sort.desc && order !== 0 && !isEmptyValue(va) && !isEmptyValue(vb)) order = -order;
    if (order !== 0) return order;
  }
  return 0;
}

function summariesOf(
  view: BaseView,
  base: BaseDefinition,
  rows: readonly RowContext[],
  problems: Problems,
  context: { this?: BaseFile | null; now?: number },
): Record<string, SummaryCell> {
  const out: Record<string, SummaryCell> = {};
  for (const [id, name] of Object.entries(view.summaries ?? {})) {
    if (typeof name !== 'string' || name === '') continue;
    const values = rows.map((row) => valueOf(row, id, 'summary', problems));
    const result = summarise(name, values, base.summaries, context);
    if (result.ok) {
      out[id] = { name, value: result.value };
    } else {
      const own = Object.hasOwn(base.summaries, name) ? base.summaries[name]! : name;
      problems.add('summary', own, result.error, name);
      out[id] = { name, value: null, error: result.error.message };
    }
  }
  return out;
}

/** The rows of a view, with the values of every column it shows. */
function rowOf(row: RowContext, columns: readonly QueryColumn[], problems: Problems): QueryRow {
  const values: Record<string, Value> = {};
  let errors: Record<string, string> | undefined;
  for (const column of columns) {
    const result = row.property(column.id);
    if (result.ok) {
      values[column.id] = result.value;
    } else {
      values[column.id] = null;
      (errors ??= {})[column.id] = result.error.message;
      valueOf(row, column.id, 'formula', problems);
    }
  }
  return { id: row.file.id, file: row.file, values, ...(errors ? { errors } : {}) };
}

/** Runs one view of a base over the notes. */
export function queryBase(query: BaseQuery): QueryResult | null {
  const { base } = query;
  const view = findView(base, query.view);
  if (!view) return null;
  const problems = new Problems();
  const now = query.now ?? Date.now();
  const shared = {
    this: query.this ?? null,
    formulas: base.formulas,
    resolve: query.resolve ?? fileResolver(query.files),
    now,
  };
  const context = { this: shared.this, now };

  const matched: RowContext[] = [];
  for (const file of query.files) {
    const row = new RowContext(file, shared);
    if (
      matches(base.filters, row, 'filter', problems) &&
      matches(view.filters, row, 'view filter', problems)
    ) {
      matched.push(row);
    }
  }

  const sorts = (view.sort ?? []).map((s) => ({ id: s.property, desc: s.direction === 'DESC' }));
  // The rows' order without a sort (and between equals): by name, as the sidebar lists notes.
  sorts.push({ id: 'file.name', desc: false });
  const rank = optionRank(query.options);
  matched.sort((a, b) => compareRows(a, b, sorts, problems, rank));

  const total = matched.length;
  const limit = view.limit !== undefined && view.limit > 0 ? Math.floor(view.limit) : null;
  const shown = limit === null ? matched : matched.slice(0, limit);

  const order = view.order && view.order.length > 0 ? view.order : ['file.name'];
  const columns: QueryColumn[] = order.map((id) => ({ id, label: propertyLabel(base, id) }));
  const rowFor = new Map<RowContext, QueryRow>();
  const rows = shown.map((row) => {
    const out = rowOf(row, columns, problems);
    rowFor.set(row, out);
    return out;
  });

  let groups: QueryGroup[] | null = null;
  if (view.groupBy?.property) {
    const by = view.groupBy.property;
    const buckets: { key: Value; rows: RowContext[] }[] = [];
    for (const row of shown) {
      const key = normaliseKey(valueOf(row, by, 'group', problems));
      let bucket = buckets.find((b) => valuesEqual(b.key, key));
      if (!bucket) {
        bucket = { key, rows: [] };
        buckets.push(bucket);
      }
      bucket.rows.push(row);
    }
    let ordered: { key: Value; rows: RowContext[] }[];
    if (view.groupOrder !== undefined) {
      // Only the groups listed, in their order, an empty one too (Board's Add Group).
      ordered = view.groupOrder.map((wanted) => {
        const key = normaliseKey(fromProperty(wanted));
        return buckets.find((b) => sameGroup(b.key, key)) ?? { key, rows: [] };
      });
    } else {
      const desc = view.groupBy.direction === 'DESC';
      ordered = [...buckets].sort((a, b) => {
        if (a.key === null || b.key === null) return a.key === b.key ? 0 : a.key === null ? 1 : -1;
        const order = orderOf(by, a.key, b.key, rank);
        return desc ? -order : order;
      });
    }
    groups = ordered.map((bucket) => ({
      key: bucket.key,
      label: bucket.key === null ? '' : toText(bucket.key),
      rows: bucket.rows.map((row) => rowFor.get(row)!),
      summaries: summariesOf(view, base, bucket.rows, problems, context),
    }));
  }

  return {
    view,
    columns,
    rows,
    groups,
    summaries: summariesOf(view, base, shown, problems, context),
    total,
    problems: problems.list,
  };
}

/** Empty text, an empty list and null are one group: the notes with no value. */
function normaliseKey(key: Value): Value {
  if (key === null) return null;
  if (typeof key === 'string' && key.trim() === '') return null;
  if (Array.isArray(key) && key.length === 0) return null;
  return key;
}

function sameGroup(a: Value, b: Value): boolean {
  if (valuesEqual(a, b)) return true;
  return a !== null && b !== null && toText(a) === toText(b);
}

/** What a cell's JSON can't say by itself: a date, a link, a duration … (`toJson` writes them). */
const RICH_TYPES = new Set<TypeName>([
  'date',
  'duration',
  'link',
  'url',
  'file',
  'regexp',
  'image',
  'icon',
  'html',
]);

interface QueryJsonRow {
  readonly id: string;
  readonly path: string;
  /** Sequential note key (e.g. `PEN-342`), always present on keyed rows even when `file.key` is not a visible column. */
  readonly key?: string;
  readonly values: Readonly<Record<string, PropertyValue>>;
  /** The type of each cell whose JSON is text standing for more (a date, a link …). */
  readonly types?: Readonly<Record<string, TypeName>>;
  readonly errors?: Readonly<Record<string, string>>;
}

interface QueryJsonSummary {
  readonly name: string;
  readonly value: PropertyValue;
  readonly type?: TypeName;
  readonly error?: string;
}

/** A view's result as JSON, for agents, the CLI and Android's engine page; its rows paged. */
export interface QueryJson {
  readonly view: { readonly id: string; readonly name: string; readonly type: string };
  readonly columns: readonly QueryColumn[];
  readonly rows: readonly QueryJsonRow[];
  /** Each group's key, name, row count and summaries, and the ids of its rows on this page. */
  readonly groups:
    | readonly {
        readonly key: PropertyValue;
        readonly label: string;
        readonly count: number;
        readonly rows: readonly string[];
        readonly summaries: Readonly<Record<string, QueryJsonSummary>>;
      }[]
    | null;
  readonly summaries: Readonly<Record<string, QueryJsonSummary>>;
  /** Notes matched before the view's limit; `shown` after it. */
  readonly total: number;
  readonly shown: number;
  readonly offset: number;
  /** Where the next page starts, or null on the last. */
  readonly next: number | null;
  readonly problems: readonly QueryProblem[];
}

function summaryJson(cell: SummaryCell): QueryJsonSummary {
  const type = typeOf(cell.value);
  return {
    name: cell.name,
    value: toJson(cell.value),
    ...(RICH_TYPES.has(type) ? { type } : {}),
    ...(cell.error !== undefined ? { error: cell.error } : {}),
  };
}

const mapValues = <A, B>(o: Readonly<Record<string, A>>, f: (a: A) => B): Record<string, B> =>
  Object.fromEntries(Object.entries(o).map(([k, v]) => [k, f(v)]));

/** A result as JSON, `limit` rows from `offset` (every row when `limit` is absent). */
export function queryJson(
  result: QueryResult,
  page: { offset?: number; limit?: number } = {},
): QueryJson {
  const offset = Math.max(0, Math.floor(page.offset ?? 0));
  const end =
    page.limit === undefined ? result.rows.length : offset + Math.max(0, Math.floor(page.limit));
  const rows = result.rows.slice(offset, end);
  const onPage = new Set(rows.map((row) => row.id));
  return {
    view: { id: result.view.id, name: result.view.name, type: result.view.type },
    columns: result.columns,
    rows: rows.map((row) => {
      let types: Record<string, TypeName> | undefined;
      const values: Record<string, PropertyValue> = {};
      for (const [id, value] of Object.entries(row.values)) {
        values[id] = toJson(value);
        const type = typeOf(value);
        if (RICH_TYPES.has(type)) (types ??= {})[id] = type;
      }
      return {
        id: row.id,
        path: row.file.path,
        ...(row.file.key ? { key: row.file.key } : {}),
        values,
        ...(types ? { types } : {}),
        ...(row.errors ? { errors: row.errors } : {}),
      };
    }),
    groups:
      result.groups?.map((group) => ({
        key: toJson(group.key),
        label: group.label,
        count: group.rows.length,
        rows: group.rows.filter((row) => onPage.has(row.id)).map((row) => row.id),
        summaries: mapValues(group.summaries, summaryJson),
      })) ?? null,
    summaries: mapValues(result.summaries, summaryJson),
    total: result.total,
    shown: result.rows.length,
    offset,
    next: end < result.rows.length ? end : null,
    problems: result.problems,
  };
}
