import type { BlockContent, Parent, Root, RootContent, Text } from 'mdast';
import type { Handle, Info, Options, State } from 'mdast-util-to-markdown';
import { classifyCharacter } from 'micromark-util-classify-character';

/**
 * mdast-util-to-markdown escapes conservatively. These rules remove escapes
 * that can never change how the text parses, so ordinary prose (`#tag` at the
 * start of a line, `AT&T`, `~5 min`) stays as written. Each rule is checked by
 * the fixture and property tests.
 */
const UNESCAPES: [RegExp, string][] = [
  // `#tag` at a line start cannot be an ATX heading: headings need a space after the #s.
  [/(^|\n)\\#(?=#*[^\s#\\])/g, '$1#'],
  // `&` only matters when it starts a character reference (`&name;`, `&#123;`).
  // `(?<!\\)(\\\\)*` keeps escaped backslashes (`\\&` is a backslash then `&`).
  [/(?<!\\)((?:\\\\)*)\\&(?![#A-Za-z0-9]*;)/g, '$1&'],
  // A single `~` cannot strike through (`~~` is required).
  [/(?<![~\\])\\~(?!~|\\~)/g, '~'],
];

/** Whether the character at `index` is preceded by an odd number of backslashes. */
function isEscaped(value: string, index: number): boolean {
  let count = 0;
  while (index - count - 1 >= 0 && value[index - count - 1] === '\\') count++;
  return count % 2 === 1;
}

const ASCII_PUNCTUATION = /[!-/:-@[-`{-~]/;

/**
 * Escapes text like the default handler, except that a literal backslash is
 * written as `\\` when the character after it is whitespace or the text's last
 * character. to-markdown sometimes writes those characters as references
 * (`&#x20;`, or `&#x61;` beside emphasis), and a bare backslash would then
 * escape the `&`.
 */
function safeText(value: string, state: State, info: Info): string {
  let out = '';
  let start = 0;
  for (let index = 0; index < value.length; index++) {
    if (value[index] !== '\\') continue;
    const rest = value.slice(index + 1);
    const next = rest[0];
    if (next === undefined || ASCII_PUNCTUATION.test(next)) continue;
    if (!/\s/.test(next) && [...rest].length !== 1) continue;
    out += state.safe(value.slice(start, index), {
      ...info,
      before: out ? out.slice(-1) : info.before,
      after: '\\',
    });
    out += '\\\\';
    start = index + 1;
  }
  return (
    out + state.safe(value.slice(start), { ...info, before: out ? out.slice(-1) : info.before })
  );
}

/** Nodes that to-markdown writes as delimiter runs (`attention` handlers). */
const ATTENTION = new Set(['emphasis', 'strong', 'delete', 'highlight']);

const reference = (character: string) =>
  `&#x${character.codePointAt(0)!.toString(16).toUpperCase()};`;
const isWhitespace = (character: string | undefined) =>
  character !== undefined && classifyCharacter(character.codePointAt(0)!) === 1;

/**
 * to-markdown writes whitespace at the inner edge of a delimiter run as a
 * character reference (`==&#x20;a==`), but only after the text handler has
 * run, so `=` beside it would be escaped for the wrong neighbour
 * (`==&#x20;== a==` closes after the `;`). The reference is written here
 * instead, in the same form, and the rest of the text is escaped next to it.
 */
const handleText: Handle = (node: Text, parent, state, info) => {
  const siblings = parent && ATTENTION.has(parent.type) ? (parent as Parent).children : [];
  let body = node.value;
  let head = '';
  let tail = '';
  if (siblings[0] === node && isWhitespace(body[0])) {
    head = reference(body[0]!);
    body = body.slice(1);
  }
  if (siblings[siblings.length - 1] === node && isWhitespace(body[body.length - 1])) {
    tail = reference(body[body.length - 1]!);
    body = body.slice(0, -1);
  }
  if (!body) return head + tail;
  const escaped = escapeText(body, node, state, {
    ...info,
    before: head ? ';' : info.before,
    after: tail ? '&' : info.after,
  });
  return head + escaped + tail;
};

/**
 * Escaped text by everything that decides it: the text, its neighbours, the constructs around it
 * and the encode list. One serializer configuration writes every note (`toMarkdownOptions`), so
 * the answer for the same inputs never changes. Most paragraphs are the same from one render of a
 * note to the next (a sync after an edit, History's versions, a read after a write), and escaping
 * is most of what writing them costs (A1786).
 *
 * Kept in two generations of `ESCAPED_KEPT` each: new answers go into `recent`, a hit in `older`
 * moves into `recent`, and a full `recent` becomes `older`. Dropping one entry at a time from a
 * full Map made every miss skip the holes at its front, which was most of the time a 10,000-note
 * notebook's first sync spent writing Markdown on Android (PEN-298).
 */
type CachedEscape = {
  ctx: string;
  out: string;
  more: Map<string, string> | null;
};

const ESCAPED_KEPT = 10_000;
const BLOCKS_KEPT = 4_000;
const COMMON_PARAGRAPH_CTX = 'P';
let recent = new Map<string, CachedEscape>();
let older = new Map<string, CachedEscape>();
let recentCount = 0;
let recentBlocks = new Map<string, string>();
let olderBlocks = new Map<string, string>();

/** Empties the escaped-text cache: for the budget that times writing with and without it. */
export function forgetEscapedText(): void {
  recent = new Map();
  older = new Map();
  recentCount = 0;
  recentBlocks = new Map();
  olderBlocks = new Map();
}

function keepBlock(key: string, value: string): void {
  recentBlocks.set(key, value);
  if (recentBlocks.size < BLOCKS_KEPT) return;
  olderBlocks = recentBlocks;
  recentBlocks = new Map();
}

function keep(text: string, ctx: string, value: string): void {
  const existing = recent.get(text);
  if (existing !== undefined) {
    if (existing.ctx === ctx) {
      existing.out = value;
      return;
    }
    if (!existing.more) existing.more = new Map();
    const isNew = !existing.more.has(ctx);
    existing.more.set(ctx, value);
    if (!isNew) return;
  } else {
    recent.set(text, { ctx, out: value, more: null });
  }
  recentCount++;
  if (recentCount < ESCAPED_KEPT) return;
  older = recent;
  recent = new Map();
  recentCount = 0;
}

function lookup(map: Map<string, CachedEscape>, text: string, ctx: string): string | undefined {
  const entry = map.get(text);
  if (entry === undefined) return undefined;
  if (entry.ctx === ctx) return entry.out;
  return entry.more?.get(ctx);
}

function contextKey(
  node: Text,
  state: State,
  info: Info,
  config: {
    readonly encode?: readonly string[] | null;
    readonly beforeNode?: { readonly type: string };
    readonly afterNode?: { readonly type: string };
  },
): string {
  const stack = state.stack;
  const data = node.data as Record<string, unknown> | undefined;
  if (
    stack.length === 1 &&
    stack[0] === 'paragraph' &&
    info.before === '\n' &&
    info.after === '\n' &&
    !config.encode &&
    !config.beforeNode &&
    !config.afterNode &&
    data === undefined
  ) {
    return COMMON_PARAGRAPH_CTX;
  }
  let key = `${stack.length}:`;
  for (let i = 0; i < stack.length; i++) {
    const item = stack[i]!;
    key += `${item.length}:${item}`;
  }
  const encode = config.encode;
  if (encode) {
    key += `|${encode.length}:`;
    for (let i = 0; i < encode.length; i++) {
      const item = encode[i]!;
      key += `${item.length}:${item}`;
    }
  } else {
    key += '|-';
  }
  const flags =
    (data?.[ESCAPE_OPEN_AUTOLINK] ? 1 : 0) |
    (data?.[ESCAPE_PERCENT] ? 2 : 0) |
    (data?.[ESCAPE_CARET] ? 4 : 0);
  const beforeType = config.beforeNode?.type ?? '';
  const afterType = config.afterNode?.type ?? '';
  return `${key}|${info.before.length}:${info.before}${info.after.length}:${info.after}${beforeType.length}:${beforeType}${afterType.length}:${afterType}|${flags}`;
}

function escapeText(text: string, node: Text, state: State, info: Info): string {
  const config = info as Info & {
    readonly encode?: readonly string[] | null;
    readonly beforeNode?: { readonly type: string };
    readonly afterNode?: { readonly type: string };
  };
  const ctx = contextKey(node, state, info, config);
  const known = lookup(recent, text, ctx);
  if (known !== undefined) return known;
  const kept = lookup(older, text, ctx);
  if (kept !== undefined) {
    keep(text, ctx, kept);
    return kept;
  }
  const value = escapeTextNow(text, node, state, info);
  keep(text, ctx, value);
  return value;
}

function escapeTextNow(text: string, node: Text, state: State, info: Info): string {
  const before = info.before.slice(-1);
  const after = info.after.slice(0, 1);
  let value = `${before}${safeText(text, state, info)}${after}`;
  for (const [pattern, replacement] of UNESCAPES) value = value.replace(pattern, replacement);
  value = value.slice(before.length, value.length - after.length);
  // A `=` touching a neighbour's `==` would lengthen that run and break the highlight.
  // Every `=` in that run is escaped: a bare `==` left beside an escaped `=` could open or close.
  if (before === '=' && value.startsWith('=')) {
    const run = /^=+/.exec(value)![0].length;
    value = '\\='.repeat(run) + value.slice(run);
  }
  if (after === '=') {
    let start = value.length;
    while (start > 0 && value[start - 1] === '=' && !isEscaped(value, start - 1)) start--;
    value = value.slice(0, start) + '\\='.repeat(value.length - start);
  }
  return escapeCaret(
    escapePercent(
      escapeOpenAutolink(
        guardEncodedEdges(escapeAsWritten(value, before, after), before, after),
        node,
      ),
      node,
      after,
    ),
    node,
  );
}

/** Set on a text node that ends in `^` right before a link: it would open an inline footnote. */
export const ESCAPE_CARET = 'penmossEscapeCaret';

/** Escapes the text's last `^` when the serialiser flagged it (`guardSpanEdges`, PEN-362). */
function escapeCaret(value: string, node: Text): string {
  const data = node.data as Record<string, unknown> | undefined;
  if (!data?.[ESCAPE_CARET] || !value.endsWith('^') || isEscaped(value, value.length - 1)) {
    return value;
  }
  return `${value.slice(0, -1)}\\^`;
}

/** Set on a text node whose `%%` must be escaped: it shares its block with a hidden comment. */
export const ESCAPE_PERCENT = 'penmossEscapePercent';

/**
 * Escapes each bare `%` that another `%` follows (in the text, or the comment after it), when the
 * serialiser flagged the text (`guardSpanEdges`): beside a comment, `%%` would pair with its
 * markers (PEN-366).
 */
function escapePercent(value: string, node: Text, after: string): string {
  const data = node.data as Record<string, unknown> | undefined;
  if (!data?.[ESCAPE_PERCENT]) return value;
  let out = '';
  for (let index = 0; index < value.length; index++) {
    const char = value[index]!;
    const next = index + 1 < value.length ? value[index + 1] : after;
    if (char === '%' && next === '%' && !isEscaped(value, index)) out += '\\%';
    else out += char;
  }
  return out;
}

/** The first characters of a delimiter run beside text: emphasis, strong, strikethrough, highlight. */
const ATTENTION_MARKER = /^[*_~=]$/;

/**
 * to-markdown leaves an intraword `_` unescaped (`a_b` cannot open or close), but beside a
 * delimiter run it may then write the text's first or last character as a reference so the run
 * can open or close (`ab_N` + `~~` becomes `ab_&#x4E;~~`). The `_` then sits beside `&`, which
 * is punctuation, and closes an enclosing `_` emphasis early (`_ab_&#x4E;~~…~~_`). So a `_` run
 * next to an edge character that touches a delimiter run is escaped (A1600).
 */
function guardEncodedEdges(value: string, before: string, after: string): string {
  // Each bare `_` in value[from, to) is escaped; one escaped by the backslash before it stays.
  const escapeRun = (from: number, to: number) => {
    let run = '';
    for (let index = from; index < to; index++) run += isEscaped(value, index) ? '_' : '\\_';
    return value.slice(0, from) + run + value.slice(to);
  };
  if (ATTENTION_MARKER.test(after)) {
    const match = /(_+)(?:\p{L}|\p{N})$/u.exec(value);
    if (match) value = escapeRun(match.index, match.index + match[1]!.length);
  }
  if (ATTENTION_MARKER.test(before)) {
    const match = /^(?:\p{L}|\p{N})(_+)/u.exec(value);
    if (match) {
      const from = match[0].length - match[1]!.length;
      value = escapeRun(from, match[0].length);
    }
  }
  return value;
}

const EMAIL_LOCAL_PART = /^[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]+@/;

/**
 * The escapes above are chosen from the raw text, but the parser reads what is
 * written, which can differ: to-markdown writes some whitespace as character
 * references (`==&#xA;` can open after all), skips an escape when it escapes the
 * next character (`<\~@a>`, whose `\~` UNESCAPES then removes), and leaves a
 * bare `==` beside an escaped `=` (`a\=== b` closes after `a=`). This pass
 * checks the written text: a bare `==` that can still open or close gets its
 * first `=` escaped, and so does a `<` that still starts an email autolink.
 */
function escapeAsWritten(value: string, before: string, after: string): string {
  // Tokens are escapes (`\x`) or single characters, so `\\=` is a backslash then a bare `=`.
  const tokens = value.match(/\\[\s\S]|[\s\S]/gu) ?? [];
  const lastCode = (token: string | undefined, fallback: string) =>
    [...(token ?? fallback)].pop()?.codePointAt(0) ?? null;
  const firstCode = (token: string | undefined, fallback: string) =>
    (token ?? fallback).codePointAt(0) ?? null;
  let offset = 0;
  for (let index = 0; index < tokens.length; index++) {
    const token = tokens[index]!;
    if (token === '<' && EMAIL_LOCAL_PART.test(value.slice(offset + 1) + after)) {
      tokens[index] = '\\<';
    } else if (token === '=') {
      let end = index;
      while (tokens[end] === '=') end++;
      const touches = (index === 0 && before === '=') || (end === tokens.length && after === '=');
      if (end - index === 2 && !touches) {
        const previous = classifyCharacter(lastCode(tokens[index - 1], before));
        const next = classifyCharacter(firstCode(tokens[end], after));
        const open = !next || (next === 2 && Boolean(previous));
        const close = !previous || (previous === 2 && Boolean(next));
        if (open || close) tokens[index] = '\\=';
      }
      offset += end - index;
      index = end - 1;
      continue;
    }
    offset += token.length;
  }
  return tokens.join('');
}

/** Set on a text node whose last `<` must be escaped (`flagOpenAutolinks` in serialize.ts). */
export const ESCAPE_OPEN_AUTOLINK = 'penmossEscapeOpenAutolink';

/**
 * Escapes the last `<` when the serialiser flagged it (`flagOpenAutolinks`):
 * it would open an email autolink running on into the next spans.
 */
function escapeOpenAutolink(value: string, node: Text): string {
  const data = node.data as Record<string, unknown> | undefined;
  if (!data?.[ESCAPE_OPEN_AUTOLINK]) return value;
  const open = value.lastIndexOf('<');
  if (open === -1 || isEscaped(value, open)) return value;
  return `${value.slice(0, open)}\\${value.slice(open)}`;
}

const FLOW_BLOCK_TYPES = new Set([
  'paragraph',
  'heading',
  'blockquote',
  'callout',
  'list',
  'code',
  'math',
  'thematicBreak',
  'table',
  'html',
  'footnoteDefinition',
  'commentBlock',
  'definition',
]);

function rootBlockKey(child: RootContent): string | null {
  if (child.type === 'list') return null;
  if (child.type === 'paragraph' && child.children.length === 1) {
    const first = child.children[0]!;
    if (first.type === 'text' && first.data === undefined) return `P:${first.value}`;
  } else if (child.type === 'heading' && child.children.length === 1) {
    const first = child.children[0]!;
    if (first.type === 'text' && first.data === undefined) return `H${child.depth}:${first.value}`;
  }
  return `J:${JSON.stringify(child)}`;
}

function flowBetween(left: BlockContent, right: BlockContent, parent: Root, state: State): string {
  for (let index = state.join.length - 1; index >= 0; index--) {
    const result = state.join[index]!(left, right, parent, state);
    if (result === true || result === 1) break;
    if (typeof result === 'number') return '\n'.repeat(1 + result);
    if (result === false) return '\n\n<!---->\n\n';
  }
  return '\n\n';
}

const handleRoot: Handle = (node: Root, _parent, state, info) => {
  const children = node.children;
  for (let i = 0; i < children.length; i++) {
    if (!FLOW_BLOCK_TYPES.has(children[i]!.type)) {
      const exit = state.enter('phrasing');
      const value = state.containerPhrasing(node, info);
      exit();
      return value;
    }
  }
  const indexStack = state.indexStack;
  const tracker = state.createTracker(info);
  const results: string[] = [];
  indexStack.push(-1);
  for (let index = 0; index < children.length; index++) {
    const child = children[index] as BlockContent;
    indexStack[indexStack.length - 1] = index;
    const key = rootBlockKey(child);
    let rendered: string | undefined;
    if (key !== null) {
      rendered = recentBlocks.get(key);
      if (rendered === undefined) {
        rendered = olderBlocks.get(key);
        if (rendered !== undefined) keepBlock(key, rendered);
      }
    }
    if (rendered === undefined) {
      rendered = state.handle(child, node, state, {
        before: '\n',
        after: '\n',
        ...tracker.current(),
      });
      if (key !== null) keepBlock(key, rendered);
    }
    results.push(tracker.move(rendered));
    if (child.type !== 'list') {
      state.bulletLastUsed = undefined;
    }
    if (index < children.length - 1) {
      results.push(
        tracker.move(flowBetween(child, children[index + 1] as BlockContent, node, state)),
      );
    }
  }
  indexStack.pop();
  return results.join('');
};

export function textEscapingToMarkdown(): Options {
  return {
    handlers: { root: handleRoot, text: handleText },
    unsafe: [
      // `<a@b.c>` is an email autolink; core only escapes `<` before letters, `/`, `!` and `?`.
      {
        character: '<',
        inConstruct: 'phrasing',
        after: "[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]+@",
      },
      // mdast-util-math declares its `$` pattern with an `after` key, which lets
      // `$` go unescaped before another escaped character (`$\``). Escape every `$`.
      {
        character: '$',
        inConstruct: 'phrasing',
        notInConstruct: [
          'autolink',
          'destinationLiteral',
          'destinationRaw',
          'reference',
          'titleQuote',
          'titleApostrophe',
        ],
      },
    ],
  };
}
