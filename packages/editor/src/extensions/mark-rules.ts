/**
 * What typing `**bold**`, `*italic*`, `~~struck~~` and `==high==` turns into a mark (A2022). As
 * markdown reads them, unlike TipTap's own rules: no space just inside the marks, so `2 * 3 * 4`
 * and `a == b == c` stay as typed; and an opening bracket, quote or dash may come before them, so
 * `(*see below*)` is italic.
 */
import { markInputRule, type InputRule } from '@tiptap/core';
import type { MarkType } from '@tiptap/pm/model';

const escaped = (text: string) => text.replace(/[*]/g, '\\$&');

/** The pattern of text between two `fence`s, ending where the caret is. */
export function fencedText(fence: string): RegExp {
  const mark = escaped(fence);
  const char = escaped(fence[0]!);
  return new RegExp(`(?<=^|[\\s([{"'“‘«—–-])(${mark}(?!\\s)([^${char}]*[^${char}\\s])${mark})$`);
}

export const markRules = (type: MarkType, ...fences: string[]): InputRule[] =>
  fences.map((fence) => markInputRule({ find: fencedText(fence), type }));
