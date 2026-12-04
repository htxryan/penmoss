/**
 * Bases' expression language (PEN-265, Bases T4): the tokenizer and parser for filters, formulas
 * and summaries as Obsidian's Bases write them (`price > 2.1`, `file.hasTag("book")`,
 * `(price / age).toFixed(2)`, `[1,2,3].filter(value > 1)`). Every node keeps where it is in the
 * text, so an error can point at it. Parsing never throws out: `parseExpression` answers with the
 * tree or the first problem.
 */

/** Where a node or problem is: `start` inclusive, `end` exclusive, in UTF-16 units. */
export interface Span {
  readonly start: number;
  readonly end: number;
}

type BinaryOperator =
  '+' | '-' | '*' | '/' | '%' | '==' | '!=' | '<' | '>' | '<=' | '>=' | '&&' | '||';

export type ExprNode = Span &
  (
    | { readonly type: 'number'; readonly value: number }
    | { readonly type: 'string'; readonly value: string }
    | { readonly type: 'boolean'; readonly value: boolean }
    | { readonly type: 'null' }
    | { readonly type: 'regexp'; readonly source: string; readonly flags: string }
    | { readonly type: 'list'; readonly items: readonly ExprNode[] }
    | {
        readonly type: 'object';
        readonly entries: readonly { readonly key: string; readonly value: ExprNode }[];
      }
    /** A bare name: a note property (`price`), or `note`, `file`, `formula`, `this`, `value` … */
    | { readonly type: 'name'; readonly name: string }
    | { readonly type: 'member'; readonly object: ExprNode; readonly name: string }
    | { readonly type: 'index'; readonly object: ExprNode; readonly index: ExprNode }
    /** `callee(args)`: a global function (callee a name) or a method (callee a member). */
    | { readonly type: 'call'; readonly callee: ExprNode; readonly args: readonly ExprNode[] }
    | { readonly type: 'unary'; readonly operator: '!' | '-'; readonly operand: ExprNode }
    | {
        readonly type: 'binary';
        readonly operator: BinaryOperator;
        readonly left: ExprNode;
        readonly right: ExprNode;
      }
  );

/** A problem in an expression, said for a person, and where it is. */
export interface ExprError extends Span {
  readonly message: string;
}

export type Parsed =
  | { readonly ok: true; readonly node: ExprNode }
  | { readonly ok: false; readonly error: ExprError };

/** How long an expression may be: longer is refused, not parsed. */
export const EXPRESSION_MAX = 10_000;

type Token = Span &
  (
    | { readonly kind: 'number'; readonly value: number }
    | { readonly kind: 'string'; readonly value: string }
    | { readonly kind: 'regexp'; readonly source: string; readonly flags: string }
    | { readonly kind: 'name'; readonly value: string }
    | { readonly kind: 'punct'; readonly value: string }
    | { readonly kind: 'end' }
  );

class ParseProblem extends Error {
  constructor(
    message: string,
    readonly span: Span,
  ) {
    super(message);
  }
}

const PUNCT = ['&&', '||', '==', '!=', '<=', '>=', '(', ')', '[', ']', '{', '}', ',', '.', ':'];
const SINGLE = new Set(['!', '<', '>', '+', '-', '*', '/', '%']);
const NAME_START = /[\p{L}_$]/u;
const NAME_PART = /[\p{L}\p{N}_$]/u;

/** Whether a `/` here starts a regular expression rather than dividing (as JavaScript decides). */
function regexAllowed(previous: Token | undefined): boolean {
  if (!previous) return true;
  if (previous.kind === 'number' || previous.kind === 'string' || previous.kind === 'regexp') {
    return false;
  }
  if (previous.kind === 'name') return false;
  if (previous.kind === 'punct') return ![')', ']', '}'].includes(previous.value);
  return true;
}

function tokenize(text: string): Token[] {
  const tokens: Token[] = [];
  let at = 0;
  while (at < text.length) {
    const char = text[at]!;
    if (/\s/.test(char)) {
      at++;
      continue;
    }
    const start = at;
    if (/[0-9]/.test(char) || (char === '.' && /[0-9]/.test(text[at + 1] ?? ''))) {
      const match = /^(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?/.exec(text.slice(at))!;
      at += match[0].length;
      tokens.push({ kind: 'number', value: Number(match[0]), start, end: at });
      continue;
    }
    if (char === '"' || char === "'") {
      let value = '';
      at++;
      while (at < text.length && text[at] !== char) {
        if (text[at] === '\\' && at + 1 < text.length) {
          const next = text[at + 1]!;
          value += next === 'n' ? '\n' : next === 't' ? '\t' : next === 'r' ? '\r' : next;
          at += 2;
        } else {
          value += text[at];
          at++;
        }
      }
      if (at >= text.length)
        throw new ParseProblem('This text has no closing quote.', { start, end: at });
      at++;
      tokens.push({ kind: 'string', value, start, end: at });
      continue;
    }
    if (char === '/' && regexAllowed(tokens.at(-1))) {
      let source = '';
      let inClass = false;
      at++;
      while (at < text.length && (text[at] !== '/' || inClass)) {
        if (text[at] === '\\' && at + 1 < text.length) {
          source += text.slice(at, at + 2);
          at += 2;
          continue;
        }
        if (text[at] === '[') inClass = true;
        else if (text[at] === ']') inClass = false;
        source += text[at];
        at++;
      }
      if (at >= text.length) {
        throw new ParseProblem('This regular expression has no closing /.', { start, end: at });
      }
      at++;
      const flags = /^[a-z]*/.exec(text.slice(at))![0];
      at += flags.length;
      try {
        new RegExp(source, flags);
      } catch {
        throw new ParseProblem("This regular expression isn't valid.", { start, end: at });
      }
      tokens.push({ kind: 'regexp', source, flags, start, end: at });
      continue;
    }
    if (NAME_START.test(char)) {
      at++;
      // A hyphen joins a name when a letter follows it straight away (`image-property`), as
      // Obsidian's property names allow; `a - b` and `a-1` still subtract.
      while (
        at < text.length &&
        (NAME_PART.test(text[at]!) ||
          (text[at] === '-' && NAME_START.test(text[at + 1] ?? '') && text[at + 1] !== '$'))
      ) {
        at++;
      }
      tokens.push({ kind: 'name', value: text.slice(start, at), start, end: at });
      continue;
    }
    const two = text.slice(at, at + 2);
    const punct = PUNCT.find((each) => each.length === 2 && each === two);
    if (punct) {
      at += 2;
      tokens.push({ kind: 'punct', value: punct, start, end: at });
      continue;
    }
    if (PUNCT.includes(char) || SINGLE.has(char)) {
      at++;
      tokens.push({ kind: 'punct', value: char, start, end: at });
      continue;
    }
    throw new ParseProblem(`“${char}” can't be used here.`, { start, end: at + 1 });
  }
  tokens.push({ kind: 'end', start: text.length, end: text.length });
  return tokens;
}

/** How tightly each binary operator binds; higher binds tighter (as in JavaScript). */
const PRECEDENCE: Readonly<Record<string, number>> = {
  '||': 1,
  '&&': 2,
  '==': 3,
  '!=': 3,
  '<': 4,
  '>': 4,
  '<=': 4,
  '>=': 4,
  '+': 5,
  '-': 5,
  '*': 6,
  '/': 6,
  '%': 6,
};

/** How deep an expression may nest before it is refused (a guard, not a limit people meet). */
const DEPTH_MAX = 200;

class Parser {
  private at = 0;
  private depth = 0;
  constructor(private readonly tokens: readonly Token[]) {}

  private peek(): Token {
    return this.tokens[this.at]!;
  }

  private next(): Token {
    return this.tokens[this.at++]!;
  }

  private isPunct(value: string): boolean {
    const token = this.peek();
    return token.kind === 'punct' && token.value === value;
  }

  private expect(value: string, what: string): Token {
    const token = this.peek();
    if (token.kind === 'punct' && token.value === value) return this.next();
    throw new ParseProblem(
      token.kind === 'end' ? `The expression ends before ${what}.` : `Expected ${what} here.`,
      token,
    );
  }

  parse(): ExprNode {
    const node = this.expression(0);
    const token = this.peek();
    if (token.kind !== 'end') {
      throw new ParseProblem('Something follows the end of the expression here.', token);
    }
    return node;
  }

  private expression(min: number): ExprNode {
    if (++this.depth > DEPTH_MAX)
      throw new ParseProblem('This expression nests too deeply.', this.peek());
    let left = this.unary();
    for (;;) {
      const token = this.peek();
      if (token.kind !== 'punct') break;
      const precedence = PRECEDENCE[token.value];
      if (precedence === undefined || precedence <= min) break;
      this.next();
      const right = this.expression(precedence);
      left = {
        type: 'binary',
        operator: token.value as BinaryOperator,
        left,
        right,
        start: left.start,
        end: right.end,
      };
    }
    this.depth--;
    return left;
  }

  private unary(): ExprNode {
    const token = this.peek();
    if (token.kind === 'punct' && (token.value === '!' || token.value === '-')) {
      this.next();
      const operand = this.unary();
      return {
        type: 'unary',
        operator: token.value,
        operand,
        start: token.start,
        end: operand.end,
      };
    }
    if (token.kind === 'punct' && token.value === '+') {
      this.next();
      return this.unary();
    }
    return this.postfix(this.primary());
  }

  private postfix(node: ExprNode): ExprNode {
    for (;;) {
      if (this.isPunct('.')) {
        this.next();
        const name = this.next();
        if (name.kind !== 'name') throw new ParseProblem('Expected a name after the dot.', name);
        node = { type: 'member', object: node, name: name.value, start: node.start, end: name.end };
      } else if (this.isPunct('[')) {
        this.next();
        const index = this.expression(0);
        const close = this.expect(']', 'a closing ]');
        node = { type: 'index', object: node, index, start: node.start, end: close.end };
      } else if (this.isPunct('(')) {
        if (node.type !== 'name' && node.type !== 'member') {
          throw new ParseProblem('Only a function or a method can be called.', this.peek());
        }
        this.next();
        const args = this.list(')');
        const close = this.expect(')', 'a closing )');
        node = { type: 'call', callee: node, args, start: node.start, end: close.end };
      } else {
        return node;
      }
    }
  }

  /** Comma-separated expressions up to (not taking) `close`; a trailing comma is fine. */
  private list(close: string): ExprNode[] {
    const items: ExprNode[] = [];
    while (!this.isPunct(close)) {
      items.push(this.expression(0));
      if (!this.isPunct(',')) break;
      this.next();
    }
    return items;
  }

  private primary(): ExprNode {
    const token = this.next();
    switch (token.kind) {
      case 'number':
        return { type: 'number', value: token.value, start: token.start, end: token.end };
      case 'string':
        return { type: 'string', value: token.value, start: token.start, end: token.end };
      case 'regexp':
        return {
          type: 'regexp',
          source: token.source,
          flags: token.flags,
          start: token.start,
          end: token.end,
        };
      case 'name':
        if (token.value === 'true' || token.value === 'false') {
          return {
            type: 'boolean',
            value: token.value === 'true',
            start: token.start,
            end: token.end,
          };
        }
        if (token.value === 'null') return { type: 'null', start: token.start, end: token.end };
        return { type: 'name', name: token.value, start: token.start, end: token.end };
      case 'end':
        throw new ParseProblem(
          token.start === 0 ? 'The expression is empty.' : 'The expression ends too soon.',
          token,
        );
      case 'punct':
        break;
    }
    if (token.value === '(') {
      const inner = this.expression(0);
      this.expect(')', 'a closing )');
      return inner;
    }
    if (token.value === '[') {
      const items = this.list(']');
      const close = this.expect(']', 'a closing ]');
      return { type: 'list', items, start: token.start, end: close.end };
    }
    if (token.value === '{') {
      const entries: { key: string; value: ExprNode }[] = [];
      while (!this.isPunct('}')) {
        const key = this.next();
        if (key.kind !== 'name' && key.kind !== 'string') {
          throw new ParseProblem('Expected a key here.', key);
        }
        this.expect(':', 'a colon after the key');
        entries.push({ key: String(key.value), value: this.expression(0) });
        if (!this.isPunct(',')) break;
        this.next();
      }
      const close = this.expect('}', 'a closing }');
      return { type: 'object', entries, start: token.start, end: close.end };
    }
    throw new ParseProblem(`“${token.value}” can't start an expression here.`, token);
  }
}

const CACHE_MAX = 2_000;
const cache = new Map<string, Parsed>();

/** An expression's tree, or the first problem in it. Parsed once per text (a bounded cache). */
export function parseExpression(text: string): Parsed {
  const known = cache.get(text);
  if (known) return known;
  let parsed: Parsed;
  if (text.length > EXPRESSION_MAX) {
    parsed = {
      ok: false,
      error: { message: 'This expression is too long.', start: 0, end: text.length },
    };
  } else {
    try {
      parsed = { ok: true, node: new Parser(tokenize(text)).parse() };
    } catch (error) {
      if (!(error instanceof ParseProblem)) throw error;
      // A problem at the very end (`1 +`) points at the last character, so it shows.
      const at = span(error.span);
      const start = at.start === at.end ? Math.max(0, at.start - 1) : at.start;
      parsed = {
        ok: false,
        error: {
          message: error.message,
          start,
          end: Math.max(at.end, Math.min(text.length, start + 1)),
        },
      };
    }
  }
  if (cache.size >= CACHE_MAX) cache.delete(cache.keys().next().value!);
  cache.set(text, parsed);
  return parsed;
}

function span(at: Span): Span {
  return { start: at.start, end: at.end };
}
