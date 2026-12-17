/**
 * Obsidian's inline footnotes (PEN-362): `^[the footnote's text]` in running text. The text is
 * markdown, kept as written (the editor reads it again to show it), between balanced brackets; a
 * backslash escapes the character after it, as everywhere in markdown.
 */
import type { Extension as FromMarkdownExtension } from 'mdast-util-from-markdown';
import type {
  Handle as ToMarkdownHandle,
  Options as ToMarkdownExtension,
} from 'mdast-util-to-markdown';
import { markdownLineEnding } from 'micromark-util-character';
import type {
  Code,
  Construct,
  Extension,
  State,
  TokenizeContext,
  Tokenizer,
} from 'micromark-util-types';
import { keepInParagraph } from './comment-syntax';
import type { InlineFootnote } from './mdast-types';
import { fromTableCell, toTableCell } from './table-pipes';

const CARET = 94;
const LEFT_BRACKET = 91;
const BACKSLASH = 92;
const RIGHT_BRACKET = 93;

const tokenizeInlineFootnote: Tokenizer = function (this: TokenizeContext, effects, ok, nok) {
  let depth = 0;
  let size = 0;
  return start;

  function start(code: Code): State | undefined {
    effects.enter('inlineFootnote');
    effects.enter('inlineFootnoteMarker');
    effects.consume(code);
    return open;
  }

  function open(code: Code): State | undefined {
    if (code !== LEFT_BRACKET) return nok(code);
    effects.consume(code);
    effects.exit('inlineFootnoteMarker');
    return between;
  }

  function between(code: Code): State | undefined {
    if (code === null) return nok(code);
    if (code === RIGHT_BRACKET && depth === 0) {
      if (size === 0) return nok(code);
      effects.enter('inlineFootnoteMarker');
      effects.consume(code);
      effects.exit('inlineFootnoteMarker');
      effects.exit('inlineFootnote');
      return ok;
    }
    if (markdownLineEnding(code)) {
      effects.enter('inlineFootnoteLineEnding');
      effects.consume(code);
      effects.exit('inlineFootnoteLineEnding');
      size++;
      return between;
    }
    effects.enter('inlineFootnoteData');
    return data(code);
  }

  function data(code: Code): State | undefined {
    if (code === null || markdownLineEnding(code) || (code === RIGHT_BRACKET && depth === 0)) {
      effects.exit('inlineFootnoteData');
      return between(code);
    }
    if (code === LEFT_BRACKET) depth++;
    if (code === RIGHT_BRACKET) depth--;
    effects.consume(code);
    size++;
    return code === BACKSLASH ? escaped : data;
  }

  function escaped(code: Code): State | undefined {
    if (code === null || markdownLineEnding(code)) return data(code);
    effects.consume(code);
    size++;
    return data;
  }
};

const inlineFootnoteConstruct: Construct = {
  name: 'inlineFootnote',
  tokenize: tokenizeInlineFootnote,
};

/** micromark syntax for `^[inline footnotes]`. */
export function inlineFootnoteSyntax(): Extension {
  return { text: { [CARET]: inlineFootnoteConstruct } };
}

export function inlineFootnoteFromMarkdown(): FromMarkdownExtension {
  return {
    enter: {
      inlineFootnote(token) {
        const node: InlineFootnote = { type: 'inlineFootnote', value: '' };
        this.enter(node, token);
      },
    },
    exit: {
      inlineFootnoteData(token) {
        const node = this.stack[this.stack.length - 1] as InlineFootnote;
        node.value += this.sliceSerialize(token);
      },
      inlineFootnoteLineEnding() {
        const node = this.stack[this.stack.length - 1] as InlineFootnote;
        node.value += '\n';
      },
      inlineFootnote(token) {
        const node = this.stack[this.stack.length - 1] as InlineFootnote;
        if (this.stack.some((parent) => parent.type === 'tableCell')) {
          node.value = fromTableCell(node.value);
        }
        this.exit(token);
      },
    },
  };
}

/**
 * An inline footnote's markdown as it can be written between `^[` and `]`: every bracket that
 * would close it early, or leave it open, is escaped. Text from the parser is balanced already.
 */
export function balancedFootnoteText(markdown: string): string {
  const chars = [...markdown];
  const open: number[] = [];
  const unmatched = new Set<number>();
  for (let index = 0; index < chars.length; index++) {
    const char = chars[index];
    if (char === '\\') {
      index++;
      continue;
    }
    if (char === '[') open.push(index);
    else if (char === ']') {
      if (open.length > 0) open.pop();
      else unmatched.add(index);
    }
  }
  for (const index of open) unmatched.add(index);
  // A backslash at the very end would escape the closing bracket.
  const out = chars.map((char, index) => (unmatched.has(index) ? `\\${char}` : char)).join('');
  return /(?<!\\)(?:\\\\)*\\$/.test(out) ? `${out}\\` : out;
}

function handleInlineFootnote(...[node, , state]: Parameters<ToMarkdownHandle>): string {
  const own = node as InlineFootnote;
  const inCell = state.stack.includes('tableCell');
  const inHeading = state.stack.includes('headingAtx') || state.stack.includes('headingSetext');
  let value = balancedFootnoteText(own.value);
  value = inCell || inHeading ? value.replace(/\n/g, ' ') : keepInParagraph(value);
  if (inCell) value = toTableCell(value);
  return `^[${value}]`;
}
handleInlineFootnote.peek = (): string => '^';

export function inlineFootnoteToMarkdown(): ToMarkdownExtension {
  return {
    handlers: { inlineFootnote: handleInlineFootnote },
    // `^` right before `[` opens an inline footnote: `\^[` cannot.
    // No escape for `^[` in text: Obsidian reads it as an inline footnote wherever it is, so the
    // codec does too, and older notes keep their bytes. A `^` right before a link is escaped
    // (`guardSpanEdges` in serialize.ts), and so is one that starts a link's text, which would
    // read as a footnote reference (`[^1](…)`).
    unsafe: [{ character: '^', inConstruct: 'label', before: '\\[' }],
  };
}
