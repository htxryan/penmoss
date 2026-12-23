/**
 * A note's plain text as the Android app's offline index stores it (T40 P6,
 * FD4): `plainText` of the note's document, cut to at most MAX_NOTE_TEXT_BYTES
 * of UTF-8 at a character boundary. The editor page reports the open note's
 * text and headings through `capNoteText`, so the phone's stored copy is cut
 * the same way wherever it came from.
 */

import type { DocJson } from '../doc-json';
import { linkLabel, linkRefOf } from '../links';

/** The most of a note's text the phone stores: 256 KB of UTF-8. */
export const MAX_NOTE_TEXT_BYTES = 256 * 1024;

const encoder = new TextEncoder();

/** The most of a note's headings (one per line) the phone stores: 64 KB. */
export const MAX_NOTE_HEADINGS_BYTES = 64 * 1024;

/** `text` cut to at most `maxBytes` of UTF-8, never inside a character. */
export function capNoteText(text: string, maxBytes: number = MAX_NOTE_TEXT_BYTES): string {
  // Each UTF-16 unit is at most 3 bytes: short text needs no encoding.
  if (text.length * 3 <= maxBytes) return text;
  const bytes = encoder.encode(text);
  if (bytes.length <= maxBytes) return text;
  let end = maxBytes;
  // Back to the first byte of a character (continuation bytes are 10xxxxxx).
  while (end > 0 && (bytes[end]! & 0xc0) === 0x80) end--;
  return new TextDecoder().decode(bytes.subarray(0, end));
}

/**
 * What an inline node with no text of its own reads as: a link its shown words, a formula its
 * LaTeX, a file its name, a line break a space. A hidden comment, a footnote's mark and markdown
 * kept as written read as nothing.
 */
function leafWords(node: DocJson): string {
  const text = (name: string) => {
    const value = node.attrs?.[name];
    return typeof value === 'string' ? value : '';
  };
  switch (node.type) {
    case 'wikilink':
      return linkLabel(linkRefOf(node.attrs), null);
    case 'inlineMath':
      return text('latex');
    case 'attachment':
      return text('name');
    case 'hardBreak':
      return ' ';
    default:
      return '';
  }
}

/** Calls `line` with each text block's words, in order, until it returns false. */
function eachLine(node: DocJson, line: (text: string, block: DocJson) => boolean | void): boolean {
  let own = '';
  for (const child of node.content ?? []) {
    if (typeof child.text === 'string') own += child.text;
    else if (child.content?.length) {
      if (!eachLine(child, line)) return false;
    } else own += leafWords(child);
  }
  return own.trim() === '' || line(own, node) !== false;
}

/**
 * A note's words, one line per text block: what search indexes, on every client and in the
 * engine, so all of them find the same notes. A link reads as the words it shows.
 */
export function noteText(body: DocJson): string {
  const lines: string[] = [];
  eachLine(body, (text) => {
    lines.push(text);
  });
  return lines.join('\n');
}

/** How much of a note's text a list or a search result shows under its title. */
const EXCERPT_LENGTH = 200;

/** `text` as one line, cut to an excerpt's length. */
export const noteExcerpt = (text: string): string =>
  text.replace(/\s+/g, ' ').trim().slice(0, EXCERPT_LENGTH);

/** What a block that isn't prose is called in an excerpt that has nothing else to show. */
const DRAWN_CODE: Readonly<Record<string, string>> = { base: 'Base', mermaid: 'Diagram' };

/**
 * The start of a note as a list or a card shows it: its prose. A base's or a diagram's source,
 * markdown kept as written (a table's formulas, HTML) and hidden comments are left out, as the
 * note itself never shows them as text. A note with nothing else says what it holds.
 */
export function bodyExcerpt(body: DocJson): string {
  let excerpt = '';
  let drawn = '';
  eachLine(body, (text, block) => {
    if (block.type === 'rawMarkdown' || block.type === 'commentBlock') return true;
    if (block.type === 'codeBlock') {
      const language = block.attrs?.['language'];
      const name =
        typeof language === 'string' ? DRAWN_CODE[language.trim().toLowerCase()] : undefined;
      if (name !== undefined) {
        drawn ||= name;
        return true;
      }
    }
    excerpt = noteExcerpt(`${excerpt} ${text}`);
    return excerpt.length < EXCERPT_LENGTH;
  });
  return excerpt || drawn;
}
