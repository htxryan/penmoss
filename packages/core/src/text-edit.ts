/**
 * The smallest single edit between two texts, for writing one into a shared (Yjs) text: what both
 * start and end with is kept, so an edit someone else makes there survives. It never cuts a
 * surrogate pair (😀 and 😁 begin with the same half): Yjs puts U+FFFD for each half of a pair it
 * has to split.
 */

export interface TextEdit {
  /** What goes, as UTF-16 offsets into the text before. */
  readonly from: number;
  readonly to: number;
  readonly insert: string;
}

const half = (text: string, index: number, kind: 0xd800 | 0xdc00) =>
  (text.charCodeAt(index) & 0xfc00) === kind;

/** Whether offset `at` falls between the two halves of a surrogate pair. */
export const cutsPair = (text: string, at: number): boolean =>
  at > 0 && at < text.length && half(text, at - 1, 0xd800) && half(text, at, 0xdc00);

/** The one replacement that turns `before` into `after`; null when they are the same. */
export function textEdit(before: string, after: string): TextEdit | null {
  if (before === after) return null;
  const max = Math.min(before.length, after.length);
  let start = 0;
  while (start < max && before[start] === after[start]) start++;
  if (cutsPair(before, start) || cutsPair(after, start)) start--;
  let end = 0;
  while (end < max - start && before[before.length - 1 - end] === after[after.length - 1 - end]) {
    end++;
  }
  if (cutsPair(before, before.length - end) || cutsPair(after, after.length - end)) end--;
  return { from: start, to: before.length - end, insert: after.slice(start, after.length - end) };
}
