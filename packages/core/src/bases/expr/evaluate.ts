/**
 * Evaluates Bases' expressions (PEN-265) against one note: its properties (`price`,
 * `note.price`, `note["price"]`), `file.*`, `formula.*` (each worked out once, a circle refused),
 * `this`, and the variables `filter`, `map`, `reduce` and summaries give (`value`, `index`, `acc`,
 * `values`). Nothing throws out: a problem comes back with where it is in the text.
 */
import { addDuration, between, parseDuration } from './dates';
import { GLOBALS, type Invocation, callMethod, methodNames, own } from './methods';
import { type ExprError, type ExprNode, type Span, parseExpression } from './parser';
import {
  type BaseFile,
  type DateValue,
  type DurationValue,
  type FileValue,
  type ObjectValue,
  type RegExpValue,
  type Value,
  TYPE_WORDS,
  compareValues,
  date,
  duration,
  fromProperty,
  isList,
  isTruthy,
  objectFrom,
  toText,
  typeOf,
  valuesEqual,
} from './values';

export type Evaluated =
  { readonly ok: true; readonly value: Value } | { readonly ok: false; readonly error: ExprError };

/** What an expression is evaluated against. */
export interface EvalContext {
  /** The note whose row this is; null for a summary, which sees only `values`. */
  readonly file: BaseFile | null;
  /** What `this` is: the base, the note it is embedded in, or the note in front. */
  readonly this?: BaseFile | null;
  /** The base's formulas, by name, as written. */
  readonly formulas?: Readonly<Record<string, string>>;
  /** Finds the file a link or path points at (`link.asFile()`, `file("…")`). */
  readonly resolve?: (target: string) => BaseFile | null;
  /** The time `now()` and `today()` say, in epoch milliseconds; the clock's when left out. */
  readonly now?: number;
  /** Variables, such as a summary's `values`. */
  readonly vars?: Readonly<Record<string, Value>>;
  /**
   * The row's formulas worked out so far, shared by every expression evaluated for the row, so
   * each formula runs once however many columns, filters and sorts use it.
   */
  readonly formulaCache?: Map<string, Evaluated>;
}

class EvalProblem extends Error {
  constructor(
    message: string,
    readonly span: Span,
  ) {
    super(message);
  }
}

/** The names an expression reads from its context, not from the note's properties. */
const CONTEXT_NAMES = new Set(['note', 'file', 'formula', 'this']);

const FILE_FIELDS = new Set([
  'name',
  'basename',
  'key',
  'path',
  'folder',
  'ext',
  'size',
  'properties',
  'tags',
  'links',
  'embeds',
  'backlinks',
  'ctime',
  'mtime',
  'file',
]);

/** A property of a note, as the expression sees it (a Date property's text is a date). */
function propertyOf(file: BaseFile, name: string): Value {
  if (!Object.hasOwn(file.properties, name)) return null;
  return fromProperty(file.properties[name]!, file.propertyTypes?.[name]);
}

function propertiesOf(file: BaseFile): ObjectValue {
  return objectFrom(Object.keys(file.properties).map((name) => [name, propertyOf(file, name)]));
}

const linkList = (targets: readonly string[] | undefined): Value[] =>
  (targets ?? []).map((target) => ({ kind: 'link', target }));

/** A field of a file: `file.name`, `this.file.folder`, … or, on `this`, one of its properties. */
function fileField(file: BaseFile, name: string): Value | undefined {
  switch (name) {
    case 'file':
      return { kind: 'file', file };
    case 'name':
      return file.name;
    case 'basename':
      return file.name.replace(/\.[^.]+$/, '');
    case 'key':
      return file.key ?? null;
    case 'path':
      return file.path;
    case 'folder':
      return file.folder;
    case 'ext':
      return file.ext;
    case 'size':
      return file.size;
    case 'properties':
    case 'note':
      return propertiesOf(file);
    case 'tags':
      return [...file.tags];
    case 'links':
      return linkList(file.links);
    case 'embeds':
      return linkList(file.embeds);
    case 'backlinks':
      return linkList(file.backlinks);
    case 'ctime':
      return date(file.ctime);
    case 'mtime':
      return date(file.mtime);
    default:
      return undefined;
  }
}

const DATE_FIELDS: Readonly<Record<string, (d: Date) => number>> = {
  year: (d) => d.getFullYear(),
  month: (d) => d.getMonth() + 1,
  day: (d) => d.getDate(),
  hour: (d) => d.getHours(),
  minute: (d) => d.getMinutes(),
  second: (d) => d.getSeconds(),
  millisecond: (d) => d.getMilliseconds(),
};

const word = (value: Value) => TYPE_WORDS[typeOf(value)];

class Evaluator {
  private readonly cache: Map<string, Evaluated>;
  private readonly now: number;

  constructor(
    private readonly ctx: EvalContext,
    private readonly stack: readonly string[] = [],
  ) {
    this.cache = ctx.formulaCache ?? new Map<string, Evaluated>();
    this.now = ctx.now ?? Date.now();
  }

  run(node: ExprNode): Evaluated {
    return this.guard(node, () => this.eval(node, this.ctx.vars ?? {}));
  }

  /** A view's property by its id: `file.name`, `formula.age`, `note.status` or `status`. */
  property(id: string): Evaluated {
    const at = { start: 0, end: id.length };
    if (id.startsWith('formula.')) {
      // A formula's column: its own problem, placed in its own text, not at this id.
      const name = id.slice('formula.'.length);
      const result = this.guard(at, () => this.formula(name, at));
      const own = this.cache.get(name);
      if (result.ok || !own || own.ok) return result;
      const prefix = `In formula “${name}”: `;
      const message = own.error.message.startsWith(prefix)
        ? own.error.message.slice(prefix.length)
        : own.error.message;
      return { ok: false, error: { ...own.error, message } };
    }
    return this.guard(at, () => {
      const file = this.ctx.file;

      if (!file) return null;
      if (id.startsWith('file.')) {
        const value = fileField(file, id.slice('file.'.length));
        return value === undefined
          ? this.fail(`A file has no field called “${id.slice(5)}”.`, at)
          : value;
      }
      return propertyOf(file, id.startsWith('note.') ? id.slice('note.'.length) : id);
    });
  }

  private guard(at: Span, work: () => Value): Evaluated {
    try {
      return { ok: true, value: work() };
    } catch (problem) {
      if (problem instanceof EvalProblem) {
        return { ok: false, error: { message: problem.message, ...problem.span } };
      }
      // A bug of ours, or a runaway (a stack too deep): said, never thrown out.
      const message =
        problem instanceof RangeError ? 'This is too much to work out.' : String(problem);
      return { ok: false, error: { message, start: at.start, end: at.end } };
    }
  }

  private fail(message: string, at: Span): never {
    throw new EvalProblem(message, { start: at.start, end: at.end });
  }

  private eval(node: ExprNode, vars: Readonly<Record<string, Value>>): Value {
    switch (node.type) {
      case 'number':
      case 'string':
      case 'boolean':
        return node.value;
      case 'null':
        return null;
      case 'regexp':
        return { kind: 'regexp', source: node.source, flags: node.flags } satisfies RegExpValue;
      case 'list':
        return node.items.map((item) => this.eval(item, vars));
      case 'object': {
        return objectFrom(node.entries.map((entry) => [entry.key, this.eval(entry.value, vars)]));
      }
      case 'name':
        return this.name(node.name, node, vars);
      case 'member':
        return this.member(node.object, node.name, node, vars);
      case 'index':
        return this.index(node, vars);
      case 'call':
        return this.call(node, vars);
      case 'unary':
        return this.unary(node, vars);
      case 'binary':
        return this.binary(node, vars);
    }
  }

  private name(name: string, at: Span, vars: Readonly<Record<string, Value>>): Value {
    if (Object.hasOwn(vars, name)) return vars[name]!;
    const file = this.ctx.file;
    switch (name) {
      case 'file':
        return file ? { kind: 'file', file } : null;
      case 'note':
        return file ? propertiesOf(file) : null;
      case 'this':
        return this.ctx.this ? { kind: 'file', file: this.ctx.this } : null;
      case 'formula':
        return this.fail('Write formula.name to use a formula.', at);
      default:
        return file ? propertyOf(file, name) : null;
    }
  }

  private formula(name: string, at: Span): Value {
    const cached = this.cache.get(name);
    if (cached) {
      if (cached.ok) return cached.value;
      this.fail(cached.error.message, at);
    }
    const formulas = this.ctx.formulas ?? {};
    if (!Object.hasOwn(formulas, name)) this.fail(`There's no formula called “${name}”.`, at);
    if (this.stack.includes(name)) {
      this.fail(
        `Circular formula: ${[...this.stack.slice(this.stack.indexOf(name)), name].join(' → ')}.`,
        at,
      );
    }
    const parsed = parseExpression(formulas[name]!);
    let result: Evaluated;
    if (!parsed.ok) {
      result = {
        ok: false,
        error: { ...parsed.error, message: `In formula “${name}”: ${parsed.error.message}` },
      };
    } else {
      // A formula sees the note, not the variables of the expression that used it.
      const inner = new Evaluator({ ...this.ctx, vars: {}, formulaCache: this.cache }, [
        ...this.stack,
        name,
      ]);
      result = inner.run(parsed.node);
      if (
        !result.ok &&
        !result.error.message.startsWith('In formula') &&
        !result.error.message.startsWith('Circular')
      ) {
        result = {
          ok: false,
          error: { ...result.error, message: `In formula “${name}”: ${result.error.message}` },
        };
      }
    }
    // A circle is the whole chain's, not this formula's alone: not kept for another start.
    if (result.ok || !result.error.message.startsWith('Circular')) this.cache.set(name, result);
    if (result.ok) return result.value;
    return this.fail(result.error.message, at);
  }

  /** `object.name` as a field, never a call. */
  private member(
    objectNode: ExprNode,
    name: string,
    at: Span,
    vars: Readonly<Record<string, Value>>,
  ): Value {
    if (objectNode.type === 'name' && !Object.hasOwn(vars, objectNode.name)) {
      if (objectNode.name === 'formula') return this.formula(name, at);
      if (objectNode.name === 'note') return this.ctx.file ? propertyOf(this.ctx.file, name) : null;
    }
    const bare =
      objectNode.type === 'name' && !Object.hasOwn(vars, objectNode.name) ? objectNode.name : null;
    return this.field(this.eval(objectNode, vars), name, at, bare === 'this', bare === 'file');
  }

  private field(object: Value, name: string, at: Span, isThis = false, isFile = false): Value {
    if (object === null) return null;
    switch (typeOf(object)) {
      case 'string':
        if (name === 'length') return [...(object as string)].length;
        break;
      case 'url':
        if (name === 'length') return (object as { href: string }).href.length;
        break;
      case 'list':
        if (name === 'length') return (object as readonly Value[]).length;
        break;
      case 'date': {
        const read = own(DATE_FIELDS, name);
        if (read) return read(new Date((object as DateValue).ms));
        break;
      }
      case 'object': {
        const entries = (object as ObjectValue).entries;
        return Object.hasOwn(entries, name) ? entries[name]! : null;
      }
      case 'file': {
        const file = (object as FileValue).file;
        const value = fileField(file, name);
        if (value !== undefined) return value;
        // `this.status`: the note's own property, as `this` is a note.
        // `this.status`, `author.asFile().born`: the note's own property; `file.` has fields only.
        if (isThis || (!isFile && !FILE_FIELDS.has(name))) return propertyOf(file, name);
        break;
      }
    }
    return this.fail(`${capital(word(object))} has no field called “${name}”.`, at);
  }

  private index(
    node: Extract<ExprNode, { type: 'index' }>,
    vars: Readonly<Record<string, Value>>,
  ): Value {
    if (node.object.type === 'name' && !Object.hasOwn(vars, node.object.name)) {
      const key = this.eval(node.index, vars);
      if (node.object.name === 'formula') {
        if (typeof key !== 'string')
          this.fail('A formula is found by its name, in quotes.', node.index);
        return this.formula(key, node);
      }
      if (node.object.name === 'note') {
        if (typeof key !== 'string')
          this.fail('A property is found by its name, in quotes.', node.index);
        return this.ctx.file ? propertyOf(this.ctx.file, key) : null;
      }
    }
    const object = this.eval(node.object, vars);
    const key = this.eval(node.index, vars);
    if (object === null) return null;
    if (isList(object) || typeof object === 'string') {
      if (typeof key !== 'number' || !Number.isInteger(key)) {
        this.fail(
          `A ${isList(object) ? 'list' : 'text'} is read by a whole number from 0.`,
          node.index,
        );
      }
      const items = isList(object) ? object : [...object];
      return key >= 0 && key < items.length ? items[key]! : null;
    }
    if (typeof key === 'string') return this.field(object, key, node);
    return this.fail(`${capital(word(object))} can't be read by ${word(key)}.`, node.index);
  }

  private call(
    node: Extract<ExprNode, { type: 'call' }>,
    vars: Readonly<Record<string, Value>>,
  ): Value {
    const callee = node.callee;
    const invocation = (name: string): Invocation => {
      const values = new Map<number, Value>();
      return {
        name,
        count: node.args.length,
        value: (i) => {
          if (!values.has(i)) values.set(i, this.eval(node.args[i]!, vars));
          return values.get(i)!;
        },
        lazy: (i, more) => this.eval(node.args[i]!, { ...vars, ...more }),
        fail: (message, i) =>
          this.fail(message, i !== undefined && node.args[i] ? node.args[i] : node),
        now: this.now,
        resolve: (target) => this.ctx.resolve?.(target) ?? null,
      };
    };
    if (callee.type === 'name') {
      if (callee.name === 'if') return this.ifCall(node, vars);
      const global = own(GLOBALS, callee.name);
      if (!global) this.fail(`There's no function called “${callee.name}”.`, callee);
      return global(invocation(callee.name));
    }
    if (callee.type !== 'member') return this.fail('Only a function can be called.', callee);
    const receiver = this.eval(callee.object, vars);
    const result = callMethod(receiver, callee.name, invocation(callee.name));
    if (result === undefined) {
      const known = methodNames(typeOf(receiver));
      const close = known.find((each) => each.toLowerCase() === callee.name.toLowerCase());
      this.fail(
        `${capital(word(receiver))} has no function called “${callee.name}”.${close ? ` Did you mean ${close}()?` : ''}`,
        { start: callee.object.end + 1, end: callee.end },
      );
    }
    return result;
  }

  /** `if(condition, then, else)`: only the branch it takes is worked out. */
  private ifCall(
    node: Extract<ExprNode, { type: 'call' }>,
    vars: Readonly<Record<string, Value>>,
  ): Value {
    if (node.args.length < 2 || node.args.length > 3) {
      this.fail(`if() takes 2 or 3 arguments, not ${node.args.length}.`, node);
    }
    if (isTruthy(this.eval(node.args[0]!, vars))) return this.eval(node.args[1]!, vars);
    return node.args[2] ? this.eval(node.args[2], vars) : null;
  }

  private unary(
    node: Extract<ExprNode, { type: 'unary' }>,
    vars: Readonly<Record<string, Value>>,
  ): Value {
    const value = this.eval(node.operand, vars);
    if (node.operator === '!') return !isTruthy(value);
    if (value === null) return null;
    if (typeof value === 'number') return -value;
    if (typeOf(value) === 'duration') {
      const d = value as DurationValue;
      return duration(-d.months, -d.ms);
    }
    return this.fail(`${capital(word(value))} can't be negative.`, node);
  }

  private binary(
    node: Extract<ExprNode, { type: 'binary' }>,
    vars: Readonly<Record<string, Value>>,
  ): Value {
    const { operator } = node;
    if (operator === '&&') {
      const left = this.eval(node.left, vars);
      return isTruthy(left) ? this.eval(node.right, vars) : left;
    }
    if (operator === '||') {
      const left = this.eval(node.left, vars);
      return isTruthy(left) ? left : this.eval(node.right, vars);
    }
    const left = this.eval(node.left, vars);
    const right = this.eval(node.right, vars);
    switch (operator) {
      case '==':
        return valuesEqual(left, right);
      case '!=':
        return !valuesEqual(left, right);
      case '<':
      case '>':
      case '<=':
      case '>=': {
        const order = compareValues(left, right);
        if (order === null) return false;
        if (operator === '<') return order < 0;
        if (operator === '>') return order > 0;
        if (operator === '<=') return order <= 0;
        return order >= 0;
      }
      default:
        return this.arithmetic(operator, left, right, node);
    }
  }

  private arithmetic(
    operator: '+' | '-' | '*' | '/' | '%',
    left: Value,
    right: Value,
    at: Span,
  ): Value {
    const lt = typeOf(left);
    const rt = typeOf(right);
    // Text joins whatever is added to it.
    if (operator === '+' && (lt === 'string' || rt === 'string')) {
      if (lt === 'date' && rt === 'string') {
        const by = parseDuration(right as string);
        if (by) return addDuration(left as DateValue, by);
      }
      return toText(left) + toText(right);
    }
    if (left === null || right === null) return null;
    if (lt === 'number' && rt === 'number') {
      const a = left as number;
      const b = right as number;
      switch (operator) {
        case '+':
          return a + b;
        case '-':
          return a - b;
        case '*':
          return a * b;
        case '/':
          return a / b;
        default:
          return a % b;
      }
    }
    if (lt === 'date') {
      const d = left as DateValue;
      if (operator === '-' && rt === 'date') return between(d, right as DateValue);
      const by =
        rt === 'duration'
          ? (right as DurationValue)
          : rt === 'string'
            ? parseDuration(right as string)
            : null;
      if (by && (operator === '+' || operator === '-'))
        return addDuration(d, by, operator === '+' ? 1 : -1);
      if (rt === 'string' && operator === '-') {
        this.fail(`“${right as string}” isn't a duration, such as "1d" or "2 hours".`, at);
      }
    }
    if (lt === 'duration' && rt === 'date' && operator === '+') {
      return addDuration(right as DateValue, left as DurationValue);
    }
    if (lt === 'duration') {
      const d = left as DurationValue;
      if (rt === 'duration' && (operator === '+' || operator === '-')) {
        const e = right as DurationValue;
        const sign = operator === '+' ? 1 : -1;
        return duration(d.months + sign * e.months, d.ms + sign * e.ms);
      }
      if (rt === 'number' && (operator === '*' || operator === '/')) {
        const n = right as number;
        if (operator === '/' && n === 0) this.fail("A duration can't be divided by 0.", at);
        const scale = operator === '*' ? n : 1 / n;
        return duration(Math.round(d.months * scale), Math.round(d.ms * scale));
      }
    }
    if (lt === 'number' && rt === 'duration' && operator === '*') {
      return this.arithmetic('*', right, left, at);
    }
    if (lt === 'list' && rt === 'list' && operator === '+') {
      return [...(left as readonly Value[]), ...(right as readonly Value[])];
    }
    const verb = {
      '+': 'added to',
      '-': 'taken from',
      '*': 'multiplied by',
      '/': 'divided by',
      '%': 'divided by',
    }[operator];
    const [first, second] = operator === '-' ? [right, left] : [left, right];
    return this.fail(`${capital(word(first))} can't be ${verb} ${word(second)}.`, at);
  }
}

function capital(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/** Evaluates a parsed expression. */
/** A view's property for a note, by its id: `file.name`, `formula.age`, `note.status`, `status`. */
export function evaluateProperty(id: string, ctx: EvalContext): Evaluated {
  return new Evaluator(ctx).property(id);
}

export function evaluate(node: ExprNode, ctx: EvalContext): Evaluated {
  return new Evaluator(ctx).run(node);
}

/** Parses and evaluates an expression's text; a parse problem comes back as an evaluation's. */
export function evaluateText(text: string, ctx: EvalContext): Evaluated {
  const parsed = parseExpression(text);
  return parsed.ok ? evaluate(parsed.node, ctx) : { ok: false, error: parsed.error };
}

/** The names an expression uses, so a view knows which properties and formulas it reads. */
export function namesUsed(node: ExprNode): {
  properties: string[];
  formulas: string[];
  file: boolean;
} {
  const properties = new Set<string>();
  const formulas = new Set<string>();
  let file = false;
  const bound = new Set(['value', 'index', 'acc', 'values']);
  const walk = (n: ExprNode): void => {
    switch (n.type) {
      case 'name':
        if (n.name === 'file') file = true;
        else if (!CONTEXT_NAMES.has(n.name) && !bound.has(n.name)) properties.add(n.name);
        return;
      case 'member':
        if (n.object.type === 'name' && n.object.name === 'formula') formulas.add(n.name);
        else if (n.object.type === 'name' && n.object.name === 'note') properties.add(n.name);
        else walk(n.object);
        return;
      case 'index':
        if (
          n.object.type === 'name' &&
          (n.object.name === 'formula' || n.object.name === 'note') &&
          n.index.type === 'string'
        ) {
          (n.object.name === 'formula' ? formulas : properties).add(n.index.value);
        } else {
          walk(n.object);
          walk(n.index);
        }
        return;
      case 'call':
        if (n.callee.type === 'member') walk(n.callee.object);
        n.args.forEach(walk);
        return;
      case 'unary':
        walk(n.operand);
        return;
      case 'binary':
        walk(n.left);
        walk(n.right);
        return;
      case 'list':
        n.items.forEach(walk);
        return;
      case 'object':
        n.entries.forEach((e) => walk(e.value));
        return;
      default:
        return;
    }
  };
  walk(node);
  return { properties: [...properties], formulas: [...formulas], file };
}
