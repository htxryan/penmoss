/**
 * Search operators (PEN-378): what a query asks of a note beyond its words, read out of the
 * query before the words go to the full-text index (`parseQuery`). Every client reads a query
 * with this one parser and checks a note with this one matcher, so `path:Projects
 * task-todo:review` finds the same notes on the Mac, the web, Android's editor page, the CLI
 * and the MCP.
 *
 * | Operator           | A note passes when                                              |
 * | ------------------ | --------------------------------------------------------------- |
 * | `path:a/b`         | its folder path and title hold `a/b`                            |
 * | `file:plan`        | its title holds `plan`                                          |
 * | `tag:area/home`    | it has the tag, or one nested under it                          |
 * | `[status]`         | it has the property, with a value                               |
 * | `[status:done]`    | the property's value holds `done` (any item of a list)          |
 * | `line:(a b)`       | one line holds every term                                       |
 * | `block:(a b)`      | one block (a paragraph, list item, heading…) holds every term   |
 * | `section:(a b)`    | one heading's section holds every term                          |
 * | `task:(a b)`       | one task holds every term; `task:` alone, any task              |
 * | `task-todo:`       | the same, among tasks still to do                               |
 * | `task-done:`       | the same, among tasks done                                      |
 * | `/regex/flags`     | the title or text matches the regular expression                |
 * | `match-case:word`  | the word, as cased (and `ignore-case:word`, whatever the case)  |
 *
 * Any operator negates with `-`. A value is a word, a `"quoted phrase"` or a `(group)` of
 * words and phrases. Terms match as written, ignoring case and accents unless the search
 * matches case. The rest of the query (words, phrases, `prefix*`, `-word`, `title:`) is left in
 * `words` for the index, unchanged.
 */
import { tagMatches } from '../tags';
import { MATCH_END, MATCH_START } from './snippet';

/** One operator, as the query wrote it. */
export type SearchOperator =
  | {
      readonly kind: 'path' | 'file' | 'tag' | 'match-case' | 'ignore-case';
      readonly value: string;
      readonly negated: boolean;
    }
  | {
      readonly kind: 'line' | 'block' | 'section' | 'task' | 'task-todo' | 'task-done';
      /** Every term must be in the same line, block, section or task; none: any. */
      readonly terms: readonly string[];
      readonly negated: boolean;
    }
  | {
      readonly kind: 'property';
      readonly name: string;
      /** Null: the property has a value at all. */
      readonly value: string | null;
      readonly negated: boolean;
    }
  | {
      readonly kind: 'regex';
      readonly source: string;
      readonly flags: string;
      readonly negated: boolean;
    };

export interface ParsedSearch {
  /** The words, phrases, `-word` and `title:` left for the full-text index. */
  readonly words: string;
  readonly operators: readonly SearchOperator[];
  /** Why part of the query was not understood (a regular expression that does not compile). */
  readonly problems: readonly string[];
}

/** A task line (core's `extractTasks`): its text and whether it is ticked. */
export interface NoteTask {
  readonly text: string;
  readonly checked: boolean;
}

/** What the operators read of a note. */
export interface OperatorTarget {
  readonly title: string;
  /** Its folder names from the top, joined by `/` (empty at the top level). */
  readonly folderPath: string;
  readonly tags: readonly string[];
  readonly properties?: Readonly<Record<string, unknown>> | undefined;
  /** Its text, one block per line, as the search index holds it. */
  readonly body: string;
  /** Its headings, one per line, in order. */
  readonly headings: string;
  readonly tasks?: readonly NoteTask[];
}

export interface OperatorOptions {
  /** Match Case is on: terms compare as cased (each `match-case:` term does anyway). */
  readonly matchCase?: boolean;
}

const VALUE_OPERATORS = new Set(['path', 'file', 'tag', 'match-case', 'ignore-case']);
const GROUP_OPERATORS = new Set(['line', 'block', 'section', 'task', 'task-todo', 'task-done']);
const OPERATOR =
  /^(-?)(path|file|tag|match-case|ignore-case|line|block|section|task-todo|task-done|task):/i;
const REGEX_FLAGS = /^[imsu]*$/;

/** The longest a regular expression may be (a pathological one could stall a search). */
const MAX_REGEX_LENGTH = 200;

/** `text` folded for comparison: lower case, without accents (as the index folds words). */
export function foldText(text: string): string {
  return text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
}

/** Where the value that starts at `at` ends: a `(group)`, a `"phrase"` or a word. */
function valueEnd(input: string, at: number): number {
  const first = input[at];
  if (first === '(') {
    let depth = 0;
    let quoted = false;
    for (let i = at; i < input.length; i++) {
      const char = input[i]!;
      if (char === '"') quoted = !quoted;
      else if (!quoted && char === '(') depth++;
      else if (!quoted && char === ')' && --depth === 0) return i + 1;
    }
    return input.length;
  }
  if (first === '"') {
    const close = input.indexOf('"', at + 1);
    return close === -1 ? input.length : close + 1;
  }
  let end = at;
  while (end < input.length && !/\s/.test(input[end]!)) end++;
  return end;
}

/** The terms of a value: a group's words and phrases, a phrase, or a word. */
function termsOf(raw: string): string[] {
  let text = raw.trim();
  if (text.startsWith('(')) text = text.slice(1, text.endsWith(')') ? -1 : undefined);
  const out: string[] = [];
  const pattern = /"([^"]*)"?|(\S+)/g;
  for (const match of text.matchAll(pattern)) {
    const term = (match[1] ?? match[2] ?? '').trim();
    if (term) out.push(term);
  }
  return out;
}

/** A value as one string: a phrase without its quotes, a group's terms joined. */
function valueOf(raw: string): string {
  return termsOf(raw).join(' ');
}

/** A `/regex/flags` starting at `at`, or null: the closing `/` ends at a space or the end. */
function regexAt(input: string, at: number): { source: string; flags: string; end: number } | null {
  if (input[at] !== '/') return null;
  for (let i = at + 1; i < input.length; i++) {
    const char = input[i]!;
    if (char === '\\') {
      i++;
      continue;
    }
    if (char !== '/') continue;
    let end = i + 1;
    while (end < input.length && !/\s/.test(input[end]!)) end++;
    const flags = input.slice(i + 1, end);
    if (!REGEX_FLAGS.test(flags)) return null;
    const source = input.slice(at + 1, i);
    return source ? { source, flags, end } : null;
  }
  return null;
}

/** A `[name]` or `[name:value]` starting at `at`, or null. */
function propertyAt(
  input: string,
  at: number,
): { name: string; value: string | null; end: number } | null {
  if (input[at] !== '[') return null;
  let quoted = false;
  for (let i = at + 1; i < input.length; i++) {
    const char = input[i]!;
    if (char === '"') quoted = !quoted;
    else if (!quoted && char === ']') {
      const inner = input.slice(at + 1, i);
      const colon = inner.indexOf(':');
      const name = (colon === -1 ? inner : inner.slice(0, colon)).trim();
      if (!name) return null;
      const value = colon === -1 ? null : valueOf(inner.slice(colon + 1));
      return { name, value: value === '' ? null : value, end: i + 1 };
    }
  }
  return null;
}

/**
 * Reads the operators out of a query; the rest is the words. Nothing here throws: a regular
 * expression that does not compile is left out, with a problem to show.
 */
export function parseSearch(input: string): ParsedSearch {
  const operators: SearchOperator[] = [];
  const problems: string[] = [];
  const words: string[] = [];
  let at = 0;
  while (at < input.length) {
    if (/\s/.test(input[at]!)) {
      at++;
      continue;
    }
    const negated = input[at] === '-' && at + 1 < input.length && !/\s/.test(input[at + 1]!);
    const from = negated ? at + 1 : at;
    const regex = regexAt(input, from);
    if (regex) {
      const problem = regexProblem(regex.source, regex.flags);
      if (problem) problems.push(problem);
      else operators.push({ kind: 'regex', source: regex.source, flags: regex.flags, negated });
      at = regex.end;
      continue;
    }
    const property = propertyAt(input, from);
    if (property) {
      operators.push({ kind: 'property', name: property.name, value: property.value, negated });
      at = property.end;
      continue;
    }
    const named = OPERATOR.exec(input.slice(at));
    if (named) {
      const kind = named[2]!.toLowerCase();
      const start = at + named[0].length;
      const end =
        start < input.length && !/\s/.test(input[start]!) ? valueEnd(input, start) : start;
      const raw = input.slice(start, end);
      if (GROUP_OPERATORS.has(kind)) {
        operators.push({
          kind: kind as 'line',
          terms: termsOf(raw),
          negated,
        });
      } else if (VALUE_OPERATORS.has(kind)) {
        const value = kind === 'tag' ? valueOf(raw).replace(/^#/, '') : valueOf(raw);
        if (value) operators.push({ kind: kind as 'path', value, negated });
      }
      at = end;
      continue;
    }
    // A word, phrase or `title:` clause: kept as written for the index.
    const end = input[from] === '"' ? valueEnd(input, from) : wordEnd(input, from);
    words.push(input.slice(at, end));
    at = end;
  }
  return { ...onlyExclusions(words, operators), problems };
}

/** A plain `-word` or `-"phrase"`: what it leaves out, or null. */
const EXCLUSION = /^-(?:"([^"]+)"|([^\s"*:]+))$/;

/**
 * Words that only leave notes out (`tag:book -Dune`, or `-Dune` alone) give the index nothing
 * to find, so they become operators: each a note's title and text must not hold. Words with
 * anything to find stay words, as the index reads `-word` itself.
 */
function onlyExclusions(
  words: readonly string[],
  operators: readonly SearchOperator[],
): Pick<ParsedSearch, 'words' | 'operators'> {
  const left = words.map((word) => EXCLUSION.exec(word));
  if (left.length === 0 || left.some((match) => match === null)) {
    return { words: words.join(' '), operators };
  }
  const excluded = left.map((match): SearchOperator => ({
    kind: 'ignore-case',
    value: (match![1] ?? match![2]!).trim(),
    negated: true,
  }));
  return { words: '', operators: [...operators, ...excluded] };
}

/** The end of a plain word, or of a `title:"phrase"`. */
function wordEnd(input: string, at: number): number {
  const titled = /^title:"/i.exec(input.slice(at));
  if (titled) return valueEnd(input, at + titled[0].length - 1);
  let end = at;
  while (end < input.length && !/[\s"]/.test(input[end]!)) end++;
  return Math.max(end, at + 1);
}

/** Why a regular expression cannot be searched with, or null. */
function regexProblem(source: string, flags = ''): string | null {
  if (source.length > MAX_REGEX_LENGTH) {
    return `A regular expression can be at most ${MAX_REGEX_LENGTH} characters.`;
  }
  try {
    new RegExp(source, flags);
    return null;
  } catch {
    return `“/${source}/” is not a regular expression Penmoss can read.`;
  }
}

/**
 * Whether a query holds an operator, by its shape alone (no parse): Android's Search uses the
 * same rule (generated into Kotlin, `SearchOperatorsCore.kt`) to send such a query to the engine
 * page, whose search reads it with `parseSearch`.
 */
export const OPERATOR_SHAPE =
  '(^|\\s)-?((path|file|tag|match-case|ignore-case|line|block|section|task-todo|task-done|task):|\\[[^\\]\\s][^\\]]*\\]|/[^/\\s](?:[^/\\\\]|\\\\.)*/[imsu]*(?=\\s|$))';

const SHAPE = new RegExp(OPERATOR_SHAPE, 'i');

/** Whether `input` looks like it holds an operator (`OPERATOR_SHAPE`). */
export function looksLikeOperators(input: string): boolean {
  return SHAPE.test(input);
}

/** The sections of a note: each heading's lines, and the lines before the first heading. */
export function sectionsOfBody(body: string, headings: string): string[] {
  const wanted = headings.split('\n').filter((line) => line.trim() !== '');
  const sections: string[][] = [[]];
  let next = 0;
  for (const line of body.split('\n')) {
    if (next < wanted.length && line.trim() === wanted[next]!.trim()) {
      sections.push([line]);
      next++;
    } else {
      sections[sections.length - 1]!.push(line);
    }
  }
  return sections.map((lines) => lines.join('\n')).filter((text) => text.trim() !== '');
}

/** Whether `text` holds `term`, as cased or folded. */
function holds(text: string, term: string, matchCase: boolean): boolean {
  return matchCase ? text.includes(term) : foldText(text).includes(foldText(term));
}

function holdsAll(text: string, terms: readonly string[], matchCase: boolean): boolean {
  return terms.every((term) => holds(text, term, matchCase));
}

/** A property's values as text: each item of a list, a scalar as written. */
function propertyTexts(value: unknown): string[] {
  if (value === null || value === undefined || value === '') return [];
  if (Array.isArray(value)) return value.flatMap(propertyTexts);
  if (typeof value === 'string') return [value];
  if (typeof value === 'number' || typeof value === 'boolean') return [String(value)];
  return [JSON.stringify(value)];
}

/** The property named `name`, whatever its case. */
function propertyOf(target: OperatorTarget, name: string): unknown {
  const properties = target.properties ?? {};
  if (name in properties) return properties[name];
  const wanted = name.toLowerCase();
  const key = Object.keys(properties).find((each) => each.toLowerCase() === wanted);
  return key === undefined ? undefined : properties[key];
}

/** The lines `op` looks in. */
function unitsOf(
  kind: 'line' | 'block' | 'section' | 'task' | 'task-todo' | 'task-done',
  target: OperatorTarget,
): string[] {
  switch (kind) {
    case 'line':
      return target.body.split(/\n/);
    case 'block':
      return target.body.split('\n');
    case 'section':
      return sectionsOfBody(target.body, target.headings);
    case 'task':
      return (target.tasks ?? []).map((task) => task.text);
    case 'task-todo':
      return (target.tasks ?? []).filter((task) => !task.checked).map((task) => task.text);
    case 'task-done':
      return (target.tasks ?? []).filter((task) => task.checked).map((task) => task.text);
  }
}

/** Compiled regular expressions, by source and flags (a search checks many notes). */
const compiled = new Map<string, RegExp>();
const MAX_COMPILED = 64;

function regexOf(source: string, flags: string, matchCase: boolean): RegExp {
  const all = matchCase || flags.includes('i') ? flags : `${flags}i`;
  const key = `${all}/${source}`;
  let regex = compiled.get(key);
  if (!regex) {
    regex = new RegExp(source, all.replace('g', ''));
    if (compiled.size >= MAX_COMPILED) compiled.delete(compiled.keys().next().value!);
    compiled.set(key, regex);
  }
  return regex;
}

/** Whether the note passes one operator (before its `-`). */
function passesOne(op: SearchOperator, target: OperatorTarget, matchCase: boolean): boolean {
  switch (op.kind) {
    case 'path': {
      const path = target.folderPath ? `${target.folderPath}/${target.title}` : target.title;
      return holds(path, op.value, false);
    }
    case 'file':
      return holds(target.title, op.value, false);
    case 'tag': {
      const wanted = op.value.toLowerCase();
      return target.tags.some((tag) => tagMatches(tag, wanted));
    }
    case 'match-case':
      return holds(`${target.title}\n${target.body}`, op.value, true);
    case 'ignore-case':
      return holds(`${target.title}\n${target.body}`, op.value, false);
    case 'property': {
      const values = propertyTexts(propertyOf(target, op.name));
      if (op.value === null) return values.length > 0;
      return values.some((value) => holds(value, op.value!, matchCase));
    }
    case 'regex':
      return regexOf(op.source, op.flags, matchCase).test(`${target.title}\n${target.body}`);
    default: {
      const units = unitsOf(op.kind, target);
      if (op.terms.length === 0) return units.length > 0;
      return units.some((unit) => holdsAll(unit, op.terms, matchCase));
    }
  }
}

/** Whether a note passes every operator of the search. */
export function matchesOperators(
  operators: readonly SearchOperator[],
  target: OperatorTarget,
  options: OperatorOptions = {},
): boolean {
  const matchCase = options.matchCase === true;
  return operators.every((op) => passesOne(op, target, matchCase) !== op.negated);
}

/**
 * With Match Case on, whether each word and phrase of the query appears in the note as cased
 * (the index matches words whatever their case).
 */
export function matchesCase(
  words: string,
  target: Pick<OperatorTarget, 'title' | 'body'>,
): boolean {
  const text = `${target.title}\n${target.body}`;
  for (const match of words.matchAll(/(-?)(?:title:)?(?:"([^"]+)"|([^\s"*]+)\*?)/gi)) {
    if (match[1]) continue;
    const term = (match[2] ?? match[3] ?? '').trim();
    if (term && !text.includes(term)) return false;
  }
  return true;
}

/** A line with each occurrence of each term (and the regular expressions' matches) marked. */
function marked(
  line: string,
  terms: readonly string[],
  regexes: readonly RegExp[],
  matchCase: boolean,
) {
  const spans: Array<[number, number]> = [];
  const folded = matchCase ? line : foldText(line);
  // Folding can change a string's length (NFD); mark only when it did not.
  const sameLength = folded.length === line.length;
  for (const term of terms) {
    const wanted = matchCase ? term : foldText(term);
    if (!wanted || !sameLength) continue;
    for (
      let at = folded.indexOf(wanted);
      at !== -1;
      at = folded.indexOf(wanted, at + wanted.length)
    ) {
      spans.push([at, at + wanted.length]);
    }
  }
  for (const regex of regexes) {
    const global = new RegExp(
      regex.source,
      regex.flags.includes('g') ? regex.flags : `${regex.flags}g`,
    );
    for (const match of line.matchAll(global)) {
      if (match[0].length > 0) spans.push([match.index, match.index + match[0].length]);
    }
  }
  spans.sort((a, b) => a[0] - b[0]);
  let out = '';
  let at = 0;
  for (const [start, end] of spans) {
    if (start < at) continue;
    out += `${line.slice(at, start)}${MATCH_START}${line.slice(start, end)}${MATCH_END}`;
    at = end;
  }
  return out + line.slice(at);
}

const SNIPPET_CHARS = 160;

/**
 * The line that best shows why a note passed (the first a line, block, task or regular
 * expression operator found), cut to about a snippet's length with its matches marked; null
 * when no operator points at a line.
 */
export function operatorSnippet(
  operators: readonly SearchOperator[],
  target: OperatorTarget,
  options: OperatorOptions = {},
): string | null {
  const matchCase = options.matchCase === true;
  const regexes = operators
    .filter(
      (op): op is Extract<SearchOperator, { kind: 'regex' }> => op.kind === 'regex' && !op.negated,
    )
    .map((op) => regexOf(op.source, op.flags, matchCase));
  for (const op of operators) {
    if (op.negated) continue;
    let line: string | undefined;
    let terms: readonly string[] = [];
    if (op.kind === 'regex') {
      line = target.body
        .split('\n')
        .find((each) => regexOf(op.source, op.flags, matchCase).test(each));
    } else if (op.kind === 'line' || op.kind === 'block' || op.kind.startsWith('task')) {
      const kind = op.kind as 'line';
      terms = 'terms' in op ? op.terms : [];
      line = unitsOf(kind, target).find((unit) => holdsAll(unit, terms, matchCase));
      if (line !== undefined && op.kind.startsWith('task')) {
        const task = (target.tasks ?? []).find((each) => each.text === line);
        line = `${task?.checked ? '☑' : '☐'} ${line}`;
      }
    } else if (op.kind === 'section') {
      terms = op.terms;
      const section = unitsOf('section', target).find((unit) => holdsAll(unit, terms, matchCase));
      line = section
        ?.split('\n')
        .find((each) => terms.some((term) => holds(each, term, matchCase)));
    }
    if (line === undefined) continue;
    const text = line.replace(/\s+/g, ' ').trim();
    const cut = text.length > SNIPPET_CHARS ? `${text.slice(0, SNIPPET_CHARS)}…` : text;
    return marked(cut, terms, regexes, matchCase);
  }
  return null;
}
