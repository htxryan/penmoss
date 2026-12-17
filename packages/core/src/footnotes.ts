/**
 * A note's footnotes (PEN-362), read from its document: what each reference's number is, which
 * definitions are used, which references have none. Numbers are drawn, never stored: a label's
 * number is the order of its first reference, counting inline footnotes too, as Obsidian and
 * GitHub number them. Labels match as markdown matches them (case and runs of spaces ignored).
 * Pure, so the editor, the Mac's panel and the Android page share it.
 */
import type { Node as PMNode } from 'prosemirror-model';

/** A footnote label GFM can read: no space, no bracket, no backslash, at most 999 characters. */
export const FOOTNOTE_LABEL = /^[^\s[\]\\]{1,999}$/;

/** A label as markdown compares labels (micromark's `normalizeIdentifier`). */
export function footnoteKey(label: string): string {
  return label
    .replace(/[\t\n\r ]+/g, ' ')
    .replace(/^ | $/g, '')
    .toLowerCase()
    .toUpperCase();
}

/** One footnote of a note, in number order. */
export interface FootnoteEntry {
  /** Its number, 1 up; null for a definition no reference uses. */
  readonly number: number | null;
  /** The label as written (`1`, `source`), or null for an inline footnote. */
  readonly label: string | null;
  /** Its text: the definition's, or the inline footnote's markdown; null with no definition. */
  readonly text: string | null;
  /** Where its definition (or the inline footnote itself) starts in the document, or null. */
  readonly definition: number | null;
  /** Where its references are, in document order (an inline footnote is its own). */
  readonly references: readonly number[];
}

/** The note's footnotes and, for drawing, each reference's number by position. */
export interface FootnoteIndex {
  /** Referenced footnotes in number order, then unused definitions in document order. */
  readonly entries: readonly FootnoteEntry[];
  /** The number each reference and inline footnote shows, by its position. */
  readonly numbers: ReadonlyMap<number, number>;
  /** Keys of labels that have a definition. */
  readonly defined: ReadonlySet<string>;
}

/** The plain text of a definition: its blocks' text, one space between them. */
function definitionText(node: PMNode): string {
  const parts: string[] = [];
  node.forEach((block) => {
    const text = block.textBetween(0, block.content.size, ' ', (leaf) => leafText(leaf));
    if (text.trim()) parts.push(text.trim());
  });
  return parts.join(' ');
}

function leafText(leaf: PMNode): string {
  switch (leaf.type.name) {
    case 'footnoteReference':
      return '';
    case 'inlineFootnote':
      return '';
    case 'hiddenComment':
      return '';
    case 'wikilink':
      return (leaf.attrs['alias'] as string | null) ?? (leaf.attrs['target'] as string);
    case 'inlineMath':
      return leaf.attrs['latex'] as string;
    case 'rawInline':
      return leaf.attrs['markdown'] as string;
    case 'hardBreak':
      return ' ';
    default:
      return '';
  }
}

/** Indexes a document's footnotes. */
export function indexFootnotes(doc: PMNode): FootnoteIndex {
  const definitions = new Map<string, { label: string; pos: number; text: string }>();
  const order: Array<{ key: string | null; pos: number; label: string | null; text?: string }> = [];
  doc.descendants((node, pos) => {
    switch (node.type.name) {
      case 'footnoteDefinition': {
        const label = node.attrs['label'] as string;
        const key = footnoteKey(label);
        // The first definition of a label is the one markdown uses.
        if (!definitions.has(key)) definitions.set(key, { label, pos, text: definitionText(node) });
        return true;
      }
      case 'footnoteReference':
        order.push({
          key: footnoteKey(node.attrs['label'] as string),
          pos,
          label: node.attrs['label'] as string,
        });
        return false;
      case 'inlineFootnote':
        order.push({ key: null, pos, label: null, text: node.attrs['markdown'] as string });
        return false;
      default:
        return !node.isLeaf;
    }
  });
  const numbers = new Map<number, number>();
  const byKey = new Map<string, { entry: FootnoteEntry & { references: number[] } }>();
  const entries: Array<FootnoteEntry & { references: number[] }> = [];
  for (const reference of order) {
    if (reference.key === null) {
      const entry = {
        number: entries.length + 1,
        label: null,
        text: reference.text ?? '',
        definition: reference.pos,
        references: [reference.pos],
      };
      entries.push(entry);
      numbers.set(reference.pos, entry.number);
      continue;
    }
    const known = byKey.get(reference.key);
    if (known) {
      known.entry.references.push(reference.pos);
      numbers.set(reference.pos, known.entry.number!);
      continue;
    }
    const definition = definitions.get(reference.key);
    const entry = {
      number: entries.length + 1,
      label: reference.label,
      text: definition?.text ?? null,
      definition: definition?.pos ?? null,
      references: [reference.pos],
    };
    entries.push(entry);
    byKey.set(reference.key, { entry });
    numbers.set(reference.pos, entry.number);
  }
  for (const [key, definition] of definitions) {
    if (byKey.has(key)) continue;
    entries.push({
      number: null,
      label: definition.label,
      text: definition.text,
      definition: definition.pos,
      references: [],
    });
  }
  return { entries, numbers, defined: new Set(definitions.keys()) };
}

/** The labels a document defines (keys), for the serialiser: a reference to none is text. */
export function definedFootnoteKeys(doc: PMNode): Set<string> {
  const keys = new Set<string>();
  doc.descendants((node) => {
    if (node.type.name === 'footnoteDefinition')
      keys.add(footnoteKey(node.attrs['label'] as string));
    return !node.isTextblock;
  });
  return keys;
}

/** The smallest whole number not yet a label in the document, for a new footnote. */
export function nextFootnoteLabel(doc: PMNode): string {
  const used = new Set<string>();
  doc.descendants((node) => {
    if (node.type.name === 'footnoteDefinition' || node.type.name === 'footnoteReference') {
      used.add(footnoteKey(node.attrs['label'] as string));
    }
    return true;
  });
  let next = 1;
  while (used.has(String(next))) next++;
  return String(next);
}
