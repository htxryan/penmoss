/**
 * Advanced Tables (PEN-364): sort a table by the caret's column, and fill its formulas, written
 * as Advanced Tables writes them, a `<!-- TBLFM: … -->` line under the table (so they round-trip
 * with Obsidian). Plain functions of the table the app sends; the app applies what they return.
 */

/** The table as the app sends it: every cell inline markdown. */
export interface Table {
  readonly header: readonly string[];
  readonly align: readonly ('left' | 'center' | 'right' | null)[];
  readonly rows: readonly { readonly id: string; readonly cells: readonly string[] }[];
  /** The caret's row (−1 in the header) and column. */
  readonly cursor: { readonly row: number; readonly column: number };
  readonly formula: string | null;
}

/** A cell's text without its markdown marks, for sorting and sums: `**12**` is `12`. */
function plain(cell: string): string {
  return cell
    .replace(/\\([\\`*_{}[\]()#+\-.!|~])/g, '$1')
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\[\[([^\]|]*\|)?([^\]]*)\]\]/g, '$2')
    .replace(/[*_~`]+/g, '')
    .trim();
}

/** A cell's number (`1,200.50`, `$3`, `-4%`, `12 kg`), or null when it holds none. */
export function numberOf(cell: string): number | null {
  const text = plain(cell).replace(/[\s,]/g, '');
  const match = /^[$€£¥]?([-+]?\d*\.?\d+(?:e[-+]?\d+)?)(%|[a-z]*)$/i.exec(text);
  if (!match) return null;
  const value = Number(match[1]);
  return Number.isFinite(value) ? value : null;
}

const collator = new Intl.Collator('en', { numeric: true, sensitivity: 'base' });

/**
 * The rows sorted by `column`: numbers as numbers when every filled cell is one, else as words
 * (with numbers in them in order: `Item 2` before `Item 10`); empty cells last either way. The
 * header stays; rows that compare the same keep their order.
 */
export function sortRows(rows: Table['rows'], column: number, descending: boolean): Table['rows'] {
  const keyed = rows.map((row, index) => ({ row, index, text: plain(row.cells[column] ?? '') }));
  const filled = keyed.filter((each) => each.text !== '');
  const numeric = filled.length > 0 && filled.every((each) => numberOf(each.text) !== null);
  const sign = descending ? -1 : 1;
  return [...keyed]
    .sort((a, b) => {
      if (!a.text || !b.text) return (a.text ? 0 : 1) - (b.text ? 0 : 1) || a.index - b.index;
      const order = numeric
        ? numberOf(a.text)! - numberOf(b.text)!
        : collator.compare(a.text, b.text);
      return order * sign || a.index - b.index;
    })
    .map((each) => each.row);
}

// ---------------------------------------------------------------------------
// Formulas.

/** What went wrong with a formula, in words for the toast. */
class FormulaError extends Error {}

/** A reference to one cell or a range, as written, relative to the cell being filled. */
interface Ref {
  readonly row: RowRef | null;
  readonly column: ColumnRef | null;
}
type RowRef =
  | { readonly kind: 'abs'; readonly n: number }
  | { readonly kind: 'rel'; readonly n: number }
  | { readonly kind: 'last' }
  | { readonly kind: 'first' }
  | { readonly kind: 'hline'; readonly n: number };
type ColumnRef =
  | { readonly kind: 'abs'; readonly n: number }
  | { readonly kind: 'rel'; readonly n: number }
  | { readonly kind: 'last' }
  | { readonly kind: 'first' };

type Node =
  | { readonly kind: 'number'; readonly value: number }
  | { readonly kind: 'ref'; readonly ref: Ref }
  | { readonly kind: 'range'; readonly from: Ref; readonly to: Ref }
  | { readonly kind: 'call'; readonly name: string; readonly args: readonly Node[] }
  | { readonly kind: 'neg'; readonly value: Node }
  | { readonly kind: 'op'; readonly op: '+' | '-' | '*' | '/'; readonly a: Node; readonly b: Node };

const FUNCTIONS = ['sum', 'vsum', 'mean', 'vmean', 'min', 'vmin', 'max', 'vmax', 'count', 'vcount'];

/** Reads `@2`, `@-1`, `@>`, `@<`, `@I`, `@II` and `$3`, `$-1`, `$>`, `$<` from `text` at `at`. */
function readRef(text: string, at: number): { ref: Ref; end: number } | null {
  let i = at;
  let row: RowRef | null = null;
  let column: ColumnRef | null = null;
  if (text[i] === '@') {
    const match = /^@(?:([+-]?\d+)|(>)|(<)|(I+))/.exec(text.slice(i));
    if (!match) return null;
    if (match[1] !== undefined)
      row = /^[+-]/.test(match[1])
        ? { kind: 'rel', n: Number(match[1]) }
        : { kind: 'abs', n: Number(match[1]) };
    else if (match[2]) row = { kind: 'last' };
    else if (match[3]) row = { kind: 'first' };
    else row = { kind: 'hline', n: match[4]!.length };
    i += match[0].length;
  }
  if (text[i] === '$') {
    const match = /^\$(?:([+-]?\d+)|(>)|(<))/.exec(text.slice(i));
    if (!match) return null;
    if (match[1] !== undefined)
      column = /^[+-]/.test(match[1])
        ? { kind: 'rel', n: Number(match[1]) }
        : { kind: 'abs', n: Number(match[1]) };
    else column = match[2] ? { kind: 'last' } : { kind: 'first' };
    i += match[0].length;
  }
  return i === at ? null : { ref: { row, column }, end: i };
}

/** Parses an expression: numbers, references, ranges, functions, + − × ÷ and brackets. */
function parseExpression(text: string): Node {
  let i = 0;
  const space = () => {
    while (text[i] === ' ') i++;
  };
  const fail = (): never => {
    throw new FormulaError(`it can’t read “${text}”`);
  };
  const primary = (): Node => {
    space();
    const char = text[i];
    if (char === '(') {
      i++;
      const inner = sum();
      space();
      if (text[i] !== ')') fail();
      i++;
      return inner;
    }
    if (char === '-') {
      i++;
      return { kind: 'neg', value: primary() };
    }
    const number = /^\d*\.?\d+/.exec(text.slice(i));
    if (number && char !== '@' && char !== '$') {
      i += number[0].length;
      return { kind: 'number', value: Number(number[0]) };
    }
    const name = /^[a-z]+/i.exec(text.slice(i));
    if (name) {
      const fn = name[0].toLowerCase();
      if (!FUNCTIONS.includes(fn)) throw new FormulaError(`it doesn’t know ${name[0]}()`);
      i += name[0].length;
      space();
      if (text[i] !== '(') fail();
      i++;
      const args: Node[] = [];
      space();
      while (text[i] !== ')') {
        args.push(sum());
        space();
        if (text[i] === ',') i++;
        else if (text[i] !== ')') fail();
      }
      i++;
      return { kind: 'call', name: fn.replace(/^v/, ''), args };
    }
    const ref = readRef(text, i);
    if (!ref) return fail();
    i = ref.end;
    if (text.startsWith('..', i)) {
      const to = readRef(text, i + 2);
      if (!to) return fail();
      i = to.end;
      return { kind: 'range', from: ref.ref, to: to.ref };
    }
    return { kind: 'ref', ref: ref.ref };
  };
  const product = (): Node => {
    let node = primary();
    for (;;) {
      space();
      const op = text[i];
      if (op !== '*' && op !== '/') return node;
      i++;
      node = { kind: 'op', op, a: node, b: primary() };
    }
  };
  const sum = (): Node => {
    let node = product();
    for (;;) {
      space();
      const op = text[i];
      if (op !== '+' && op !== '-') return node;
      i++;
      node = { kind: 'op', op, a: node, b: product() };
    }
  };
  const node = sum();
  space();
  if (i !== text.length) fail();
  return node;
}

/** One formula: where it writes (a cell, or a whole column), what it computes, and its format. */
interface Formula {
  readonly text: string;
  readonly target: Ref;
  readonly expression: Node;
  /** Decimal places from `;%.2f`, or null to write the number as it is. */
  readonly places: number | null;
}

/** The formulas in a TBLFM line (`<!-- TBLFM: $3=$1*$2::@>$3=sum(@I..@-1) -->`). */
export function parseFormulas(line: string): Formula[] {
  const match = /^<!--\s*TBLFM:\s*(.*?)\s*-->$/.exec(line.trim());
  if (!match) throw new FormulaError('its formula line isn’t one it can read');
  return match[1]!
    .split('::')
    .map((part) => part.trim())
    .filter(Boolean)
    .map((text) => {
      const [assignment = '', format] = text.split(';');
      const eq = assignment.indexOf('=');
      if (eq < 0) throw new FormulaError(`“${text}” has no =`);
      const target = readRef(assignment.slice(0, eq).trim(), 0);
      if (!target || target.end !== assignment.slice(0, eq).trim().length)
        throw new FormulaError(`“${text}” doesn’t say which cell it fills`);
      const places = format ? /^%\.(\d)f$/.exec(format.trim()) : null;
      if (format && !places) throw new FormulaError(`“${text}” has a format it can’t read`);
      return {
        text,
        target: target.ref,
        expression: parseExpression(assignment.slice(eq + 1).trim()),
        places: places ? Number(places[1]) : null,
      };
    });
}

/**
 * The table's cells as a grid (row 1 the header, rows 2… the body, as Advanced Tables counts
 * them), filled by each formula in turn. Throws a FormulaError, naming the formula, when one
 * can't be read or names a cell the table hasn't.
 */
export function evaluate(table: Table): Table['rows'] {
  if (!table.formula) throw new FormulaError('this table has no formulas (a TBLFM line under it)');
  const width = table.header.length;
  const grid: string[][] = [[...table.header], ...table.rows.map((row) => [...row.cells])];
  const height = grid.length;
  const formulas = parseFormulas(table.formula);
  formulas.forEach((formula, index) => {
    const which = formulas.length > 1 ? `Formula ${index + 1} (${formula.text})` : formula.text;
    try {
      const targetColumn = (here: number) => resolveColumn(formula.target.column, here, width);
      const cells: [number, number][] = [];
      if (formula.target.row === null) {
        // A column formula fills every body row.
        const column = targetColumn(1);
        for (let row = 2; row <= height; row++) cells.push([row, column]);
      } else {
        const row = resolveRow(formula.target.row, 1, height);
        cells.push([row, targetColumn(1)]);
      }
      for (const [row, column] of cells) {
        const value = compute(formula.expression, { row, column, grid, width, height });
        grid[row - 1]![column - 1] = format(value, formula.places);
      }
    } catch (error) {
      if (error instanceof FormulaError) throw new FormulaError(`${which}: ${error.message}`);
      throw error;
    }
  });
  return table.rows.map((row, index) => ({ id: row.id, cells: grid[index + 1]! }));
}

interface Here {
  readonly row: number;
  readonly column: number;
  readonly grid: readonly (readonly string[])[];
  readonly width: number;
  readonly height: number;
}

function resolveRow(ref: RowRef, here: number, height: number): number {
  const row =
    ref.kind === 'abs'
      ? ref.n
      : ref.kind === 'rel'
        ? here + ref.n
        : ref.kind === 'last'
          ? height
          : ref.kind === 'first'
            ? 1
            : // @I is the line under the header: as a start, the first body row (the only line).
              ref.n === 1
              ? 2
              : height + 1;
  if (row < 1 || row > height) throw new FormulaError(`it names row ${row}, which isn’t there`);
  return row;
}

function resolveColumn(ref: ColumnRef | null, here: number, width: number): number {
  if (ref === null) return here;
  const column =
    ref.kind === 'abs'
      ? ref.n
      : ref.kind === 'rel'
        ? here + ref.n
        : ref.kind === 'last'
          ? width
          : 1;
  if (column < 1 || column > width)
    throw new FormulaError(`it names column ${column}, which isn’t there`);
  return column;
}

function cellValue(here: Here, ref: Ref): number {
  const row = ref.row === null ? here.row : resolveRow(ref.row, here.row, here.height);
  const column = resolveColumn(ref.column, here.column, here.width);
  return numberOf(here.grid[row - 1]![column - 1] ?? '') ?? 0;
}

function rangeValues(here: Here, from: Ref, to: Ref): number[] {
  const rowOf = (ref: Ref) =>
    ref.row === null ? here.row : resolveRow(ref.row, here.row, here.height);
  const columnOf = (ref: Ref) => resolveColumn(ref.column, here.column, here.width);
  const [r1, r2] = [rowOf(from), rowOf(to)].sort((a, b) => a - b) as [number, number];
  const [c1, c2] = [columnOf(from), columnOf(to)].sort((a, b) => a - b) as [number, number];
  const out: number[] = [];
  for (let row = r1; row <= r2; row++)
    for (let column = c1; column <= c2; column++) {
      const value = numberOf(here.grid[row - 1]![column - 1] ?? '');
      if (value !== null) out.push(value);
    }
  return out;
}

function compute(node: Node, here: Here): number {
  switch (node.kind) {
    case 'number':
      return node.value;
    case 'ref':
      return cellValue(here, node.ref);
    case 'range':
      throw new FormulaError('a range goes inside sum(), mean(), min(), max() or count()');
    case 'neg':
      return -compute(node.value, here);
    case 'op': {
      const a = compute(node.a, here);
      const b = compute(node.b, here);
      if (node.op === '+') return a + b;
      if (node.op === '-') return a - b;
      if (node.op === '*') return a * b;
      if (b === 0) throw new FormulaError('it divides by zero');
      return a / b;
    }
    case 'call': {
      const values = node.args.flatMap((arg) =>
        arg.kind === 'range' ? rangeValues(here, arg.from, arg.to) : [compute(arg, here)],
      );
      if (node.name === 'count') return values.length;
      if (node.name === 'sum') return values.reduce((a, b) => a + b, 0);
      if (values.length === 0) throw new FormulaError(`${node.name}() has no numbers`);
      if (node.name === 'mean') return values.reduce((a, b) => a + b, 0) / values.length;
      if (node.name === 'min') return Math.min(...values);
      return Math.max(...values);
    }
  }
}

/** A result as a cell's text: whole numbers plainly, others without float noise. */
function format(value: number, places: number | null): string {
  if (!Number.isFinite(value)) throw new FormulaError('its answer isn’t a number');
  if (places !== null) return value.toFixed(places);
  return String(Number(value.toPrecision(12)));
}
