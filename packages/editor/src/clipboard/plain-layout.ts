/**
 * Plain text whose layout means something: code, by its indentation, and rows of cells, by their
 * tabs. As paragraphs both would lose it, since a paragraph's markdown keeps neither.
 */

const linesOf = (text: string) => text.replace(/\r\n?/g, '\n').replace(/\n+$/, '').split('\n');
const indentOf = (line: string) => /^[ \t]*/.exec(line)![0].replace(/\t/g, '    ').length;

/** A line's end that opens a block in most languages (`if (x) {`, `call(`, `=>`), or a tag alone. */
const OPENS = /(?:[{([]|=>)$|^\s*<[a-z][\w.-]*(?:\s[^<>]*)?>$/i;
/** A block opened by words: Python's keyword and colon, Ruby's names, a shell's `then` and `do`. */
const OPENS_WORD =
  /^\s*(?:async\s+)?(?:def|class|if|elif|else|for|while|try|except|finally|with|match|case)\b.*:$|^\s*(?:def\s+[\w.?!]+|(?:class|module)\s+[A-Z][\w:]*(?:\s*<\s*[\w:]+)?)$|\bdo\s*\|[^|]*\|$|;\s*(?:then|do)$/;
/** YAML's: a key alone, over another key. */
const KEY = /^\s*(?:-\s+)?[\w.-]+:$/;
const KEY_VALUE = /^\s*(?:-\s+)?[\w.-]+:(?:\s+\S.*)?$/;

/**
 * Whether plain text is code: some line opens a block, and the next one is indented under it.
 * Indentation alone isn't enough: an address and an email's paragraphs have it too.
 */
export function looksLikeCode(text: string): boolean {
  const lines = linesOf(text).filter((line) => line.trim() !== '');
  return lines.some((line, i) => {
    const next = lines[i + 1];
    if (next === undefined || indentOf(next) <= indentOf(line)) return false;
    const opener = line.trimEnd();
    return (
      OPENS.test(opener) || OPENS_WORD.test(opener) || (KEY.test(opener) && KEY_VALUE.test(next))
    );
  });
}

/**
 * Whether plain text is a table's rows: two or more lines, each with the same number of tabs.
 * Lines that all start with a tab are indented, not rows with an empty first cell.
 */
export function looksLikeRows(text: string): boolean {
  const lines = linesOf(text);
  const tabs = (line: string) => line.split('\t').length - 1;
  const count = tabs(lines[0]!);
  return (
    lines.length > 1 &&
    count > 0 &&
    lines.every((line) => tabs(line) === count) &&
    lines.some((line) => !line.startsWith('\t'))
  );
}
