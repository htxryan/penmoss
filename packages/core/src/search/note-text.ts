/**
 * A note's plain text as the Android app's offline index stores it (T40 P6,
 * FD4): `plainText` of the note's document, cut to at most MAX_NOTE_TEXT_BYTES
 * of UTF-8 at a character boundary. The editor page reports the open note's
 * text and headings through `capNoteText`, so the phone's stored copy is cut
 * the same way wherever it came from.
 */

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

/** How much of a note's text a list or a search result shows under its title. */
const EXCERPT_LENGTH = 200;

/** The start of a note's text as one line, for a list or a search result. */
export const noteExcerpt = (text: string): string =>
  text.replace(/\s+/g, ' ').trim().slice(0, EXCERPT_LENGTH);
