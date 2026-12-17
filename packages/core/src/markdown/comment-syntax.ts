/**
 * Obsidian's hidden comments (PEN-366): `%%inline%%` inside running text, and a block that opens
 * and closes with a line of its own `%%`. What is between the markers is kept as written: no
 * markdown inside a comment is read, as Obsidian reads none.
 *
 * The inline form follows the code span's shape (an opening run, a closing run, data between,
 * line endings allowed inside a paragraph). The block form follows the fenced code block's (lazy
 * lines end it, so it never runs out of its blockquote or list item). A block with no closing line
 * runs to the end of its container and is marked `closed: false`, so the codec keeps it verbatim
 * (`parse.ts`) instead of writing a closing line that was never there.
 */
import type { Extension as FromMarkdownExtension } from 'mdast-util-from-markdown';
import type {
  Handle as ToMarkdownHandle,
  Options as ToMarkdownExtension,
} from 'mdast-util-to-markdown';
import { markdownLineEnding, markdownSpace } from 'micromark-util-character';
import type {
  Code,
  Construct,
  Extension,
  State,
  TokenizeContext,
  Tokenizer,
} from 'micromark-util-types';
import type { CommentBlock, HiddenComment } from './mdast-types';
import { fromTableCell, toTableCell } from './table-pipes';

const PERCENT = 37;

/** The same characters as the text, as written between `%%` markers in running text. */
export const INLINE_COMMENT_MARKER = '%%';

/**
 * The lines of a comment's or inline footnote's text that would start a block of their own after
 * a line break (a heading, a quote, a list, a fence, a table, HTML, a blank line), so their line
 * break is written as a space. Other breaks are kept, as the source had them.
 */
const INTERRUPTS = /^[ \t]*(?:[#>*+\-=`~<|]|\d{1,9}[.)]|$)/;

/** `text` with each line break that would end its paragraph written as a space. */
export function keepInParagraph(text: string): string {
  return text
    .split('\n')
    .reduce((out, line, index) =>
      index === 0 ? line : `${out}${INTERRUPTS.test(line) ? ' ' : '\n'}${line}`,
    );
}

/**
 * A hidden comment's text as it can be written between `%%` markers: no `%%` inside it, and no
 * `%` at either end (which would join a marker). Breaks the run with a space; the editor never
 * makes such text, so this only guards content from elsewhere.
 */
export function writableCommentText(text: string): string {
  let value = text;
  while (value.includes('%%')) value = value.replace('%%', '% %');
  if (value.startsWith('%')) value = ` ${value}`;
  if (value.endsWith('%')) value = `${value} `;
  return value;
}

// ── Inline: %%text%% ────────────────────────────────────────────────────────────────────────

const closeInline: Construct = {
  partial: true,
  tokenize(effects, ok, nok) {
    return first;
    function first(code: Code): State | undefined {
      if (code !== PERCENT) return nok(code);
      effects.enter('hiddenCommentMarker');
      effects.consume(code);
      return second;
    }
    function second(code: Code): State | undefined {
      if (code !== PERCENT) return nok(code);
      effects.consume(code);
      effects.exit('hiddenCommentMarker');
      return ok;
    }
  },
};

const tokenizeInline: Tokenizer = function (this: TokenizeContext, effects, ok, nok) {
  const previous = this.previous;
  const events = this.events;
  let size = 0;
  return start;

  function start(code: Code): State | undefined {
    // `%%%` never opens: a `%` right before the run would join it (unless it was escaped).
    // Right after another comment, its closing `%%` is done: the next one may open.
    const last = events[events.length - 1]?.[1].type;
    if (previous === PERCENT && last !== 'characterEscape' && last !== 'hiddenComment') {
      return nok(code);
    }
    effects.enter('hiddenComment');
    effects.enter('hiddenCommentMarker');
    effects.consume(code);
    return openSecond;
  }

  function openSecond(code: Code): State | undefined {
    if (code !== PERCENT) return nok(code);
    effects.consume(code);
    effects.exit('hiddenCommentMarker');
    return openAfter;
  }

  function openAfter(code: Code): State | undefined {
    if (code === PERCENT) return nok(code);
    return between(code);
  }

  function between(code: Code): State | undefined {
    if (code === null) return nok(code);
    if (code === PERCENT) {
      return effects.attempt(closeInline, size > 0 ? done : nok, data)(code);
    }
    if (markdownLineEnding(code)) {
      effects.enter('hiddenCommentLineEnding');
      effects.consume(code);
      effects.exit('hiddenCommentLineEnding');
      size++;
      return between;
    }
    return data(code);
  }

  function data(code: Code): State | undefined {
    effects.enter('hiddenCommentData');
    effects.consume(code);
    size++;
    return dataMore;
  }

  function dataMore(code: Code): State | undefined {
    if (code === null || code === PERCENT || markdownLineEnding(code)) {
      effects.exit('hiddenCommentData');
      return between(code);
    }
    effects.consume(code);
    return dataMore;
  }

  function done(code: Code): State | undefined {
    effects.exit('hiddenComment');
    return ok(code);
  }
};

const inlineComment: Construct = { name: 'hiddenComment', tokenize: tokenizeInline };

// ── Block: a line of %%, the comment's lines, a line of %% ──────────────────────────────────

const nonLazyContinuation: Construct = {
  partial: true,
  tokenize(this: TokenizeContext, effects, ok, nok) {
    const { parser } = this;
    const line = () => this.now().line;
    return start;
    function start(code: Code): State | undefined {
      if (code === null) return nok(code);
      effects.enter('lineEnding');
      effects.consume(code);
      effects.exit('lineEnding');
      return after;
    }
    function after(code: Code): State | undefined {
      return parser.lazy[line()] ? nok(code) : ok(code);
    }
  },
};

/** Spaces or tabs, consumed as one `whitespace` token, then `next`. */
function spaces(
  effects: Parameters<Tokenizer>[0],
  next: (code: Code) => State | undefined,
  type: 'whitespace' | 'linePrefix' = 'whitespace',
): (code: Code) => State | undefined {
  return function start(code: Code): State | undefined {
    if (!markdownSpace(code)) return next(code);
    effects.enter(type);
    return more(code);
  };
  function more(code: Code): State | undefined {
    if (markdownSpace(code)) {
      effects.consume(code);
      return more;
    }
    effects.exit(type);
    return next(code);
  }
}

const tokenizeBlock: Tokenizer = function (this: TokenizeContext, effects, ok, nok) {
  const { interrupt } = this;
  const closeFence: Construct = { partial: true, tokenize: tokenizeCloseFence };
  return start;

  function start(code: Code): State | undefined {
    // Like a fence, a comment never interrupts a paragraph: `%%` inside one is inline.
    if (interrupt) return nok(code);
    effects.enter('commentBlock');
    effects.enter('commentBlockFence');
    effects.enter('commentBlockFenceSequence');
    effects.consume(code);
    return openSecond;
  }

  function openSecond(code: Code): State | undefined {
    if (code !== PERCENT) return nok(code);
    effects.consume(code);
    effects.exit('commentBlockFenceSequence');
    return spaces(effects, openAfter);
  }

  function openAfter(code: Code): State | undefined {
    if (code !== null && !markdownLineEnding(code)) return nok(code);
    effects.exit('commentBlockFence');
    return atBreak(code);
  }

  function atBreak(code: Code): State | undefined {
    return effects.check(nonLazyContinuation, atNonLazyBreak, after)(code);
  }

  function atNonLazyBreak(code: Code): State | undefined {
    return effects.attempt(closeFence, closed, contentBefore)(code);
  }

  function contentBefore(code: Code): State | undefined {
    effects.enter('commentBlockLineEnding');
    effects.consume(code);
    effects.exit('commentBlockLineEnding');
    return beforeChunk;
  }

  function beforeChunk(code: Code): State | undefined {
    if (code === null || markdownLineEnding(code)) return atBreak(code);
    effects.enter('commentBlockValue');
    return chunk(code);
  }

  function chunk(code: Code): State | undefined {
    if (code === null || markdownLineEnding(code)) {
      effects.exit('commentBlockValue');
      return atBreak(code);
    }
    effects.consume(code);
    return chunk;
  }

  function closed(code: Code): State | undefined {
    effects.exit('commentBlock');
    return ok(code);
  }

  function after(code: Code): State | undefined {
    effects.exit('commentBlock');
    return ok(code);
  }

  function tokenizeCloseFence(
    this: TokenizeContext,
    inner: Parameters<Tokenizer>[0],
    okClose: Parameters<Tokenizer>[1],
    nokClose: Parameters<Tokenizer>[2],
  ): State {
    return lineBreak;
    function lineBreak(code: Code): State | undefined {
      inner.enter('lineEnding');
      inner.consume(code);
      inner.exit('lineEnding');
      inner.enter('commentBlockFence');
      return spaces(inner, first, 'linePrefix');
    }
    function first(code: Code): State | undefined {
      if (code !== PERCENT) return nokClose(code);
      inner.enter('commentBlockFenceSequence');
      inner.consume(code);
      return second;
    }
    function second(code: Code): State | undefined {
      if (code !== PERCENT) return nokClose(code);
      inner.consume(code);
      inner.exit('commentBlockFenceSequence');
      return spaces(inner, end);
    }
    function end(code: Code): State | undefined {
      if (code !== null && !markdownLineEnding(code)) return nokClose(code);
      inner.exit('commentBlockFence');
      return okClose(code);
    }
  }
};

const blockComment: Construct = { name: 'commentBlock', tokenize: tokenizeBlock, concrete: true };

/** micromark syntax for `%%inline%%` comments and `%%` comment blocks. */
export function commentSyntax(): Extension {
  return { text: { [PERCENT]: inlineComment }, flow: { [PERCENT]: blockComment } };
}

export function commentFromMarkdown(): FromMarkdownExtension {
  let fences = 0;
  let lines: string[] = [];
  return {
    enter: {
      hiddenComment(token) {
        const node: HiddenComment = { type: 'hiddenComment', value: '' };
        this.enter(node, token);
      },
      commentBlock(token) {
        fences = 0;
        lines = [];
        const node: CommentBlock = { type: 'commentBlock', value: '', closed: false };
        this.enter(node, token);
      },
    },
    exit: {
      hiddenCommentData(token) {
        const node = this.stack[this.stack.length - 1] as HiddenComment;
        node.value += this.sliceSerialize(token);
      },
      hiddenCommentLineEnding() {
        const node = this.stack[this.stack.length - 1] as HiddenComment;
        node.value += '\n';
      },
      hiddenComment(token) {
        const node = this.stack[this.stack.length - 1] as HiddenComment;
        if (this.stack.some((parent) => parent.type === 'tableCell')) {
          node.value = fromTableCell(node.value);
        }
        this.exit(token);
      },
      commentBlockFence() {
        fences++;
      },
      commentBlockLineEnding() {
        lines.push('');
      },
      commentBlockValue(token) {
        lines[lines.length - 1] += this.sliceSerialize(token);
      },
      commentBlock(token) {
        const node = this.stack[this.stack.length - 1] as CommentBlock;
        node.value = lines.join('\n');
        node.closed = fences === 2;
        this.exit(token);
      },
    },
  };
}

function handleHiddenComment(...[node, , state]: Parameters<ToMarkdownHandle>): string {
  const own = node as HiddenComment;
  const inCell = state.stack.includes('tableCell');
  const inHeading = state.stack.includes('headingAtx') || state.stack.includes('headingSetext');
  let value = writableCommentText(own.value);
  value = inCell || inHeading ? value.replace(/\n/g, ' ') : keepInParagraph(value);
  if (inCell) value = toTableCell(value);
  return `${INLINE_COMMENT_MARKER}${value}${INLINE_COMMENT_MARKER}`;
}
handleHiddenComment.peek = (): string => '%';

/** A block comment's text as it can be written: no line of its own `%%`, which would close it. */
export function writableBlockComment(text: string): string {
  return text
    .split('\n')
    .map((line) => (/^[ \t]*%%[ \t]*$/.test(line) ? `${line}%` : line))
    .join('\n');
}

const handleCommentBlock: ToMarkdownHandle = (node: CommentBlock) => {
  const value = writableBlockComment(node.value);
  return value ? `%%\n${value}\n%%` : '%%\n%%';
};

export function commentToMarkdown(): ToMarkdownExtension {
  return {
    handlers: { hiddenComment: handleHiddenComment, commentBlock: handleCommentBlock },
    // No escape for `%%` in text: Obsidian reads `%%…%%` as a comment wherever it is, so the
    // codec does too, and notes written before comments were modelled keep their bytes. Only a
    // `%` right before a comment is escaped (`guardSpanEdges` in serialize.ts).
  };
}
