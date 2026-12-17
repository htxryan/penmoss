/**
 * Templates and Note Composer in the editor (PEN-363, PEN-373), shared by the Mac app, the web and
 * Android's editor page: putting a filled template in at the caret, finding what Extract to New
 * Note takes, leaving a link or embed in its place, and turning unlinked mentions into links.
 * Each change is one transaction, so one undo step.
 */
import type { Editor } from '@tiptap/core';
import { Fragment, Slice, type Node as PMNode, type Schema } from '@tiptap/pm/model';
import { TextSelection, type EditorState, type Transaction } from '@tiptap/pm/state';

/** Where a template's caret goes (Templater's `{{cursor}}`); `@penmoss/model/templates`' too. */
export const CURSOR_MARK = '';

/** Every position of the cursor mark in `doc`, in order. */
function cursorMarks(doc: PMNode): number[] {
  const found: number[] = [];
  doc.descendants((node, pos) => {
    if (!node.isText) return true;
    const text = node.text ?? '';
    for (let at = text.indexOf(CURSOR_MARK); at >= 0; at = text.indexOf(CURSOR_MARK, at + 1)) {
      found.push(pos + at);
    }
    return false;
  });
  return found;
}

/** Takes every cursor mark out of `tr`'s document; returns where the first one stood. */
function takeMarks(tr: Transaction): number | null {
  const marks = cursorMarks(tr.doc);
  for (const pos of [...marks].reverse()) tr.delete(pos, pos + 1);
  return marks[0] ?? null;
}

/**
 * A body (a document's JSON, as `@penmoss/model/templates` parses it) as a slice to put in at the
 * caret: a paragraph at either edge is open, so its text joins the line it lands on.
 */
export function bodySlice(schema: Schema, body: unknown): Slice | null {
  let doc: PMNode;
  try {
    doc = schema.nodeFromJSON(body);
  } catch {
    return null;
  }
  if (doc.content.size === 0) return null;
  const open = (node: PMNode | null) => (node?.type.name === 'paragraph' ? 1 : 0);
  return new Slice(doc.content, open(doc.firstChild), open(doc.lastChild));
}

/**
 * Puts a filled template's body in place of the selection, as one undo step (PEN-363). The caret
 * goes where `{{cursor}}` was (Templater), else after what went in.
 */
export function insertTemplate(editor: Editor, body: unknown): boolean {
  const slice = bodySlice(editor.schema, body);
  if (!slice) return false;
  const { state } = editor;
  const { from, to } = state.selection;
  const tr = state.tr.replaceRange(from, to, slice);
  const end = tr.mapping.map(to, 1);
  const steps = tr.steps.length;
  const cursor = takeMarks(tr);
  const at = cursor ?? tr.mapping.slice(steps).map(end);
  tr.setSelection(TextSelection.near(tr.doc.resolve(Math.min(at, tr.doc.content.size))));
  editor.view.dispatch(tr.scrollIntoView());
  return true;
}

/** What Extract to New Note takes: a range of the note, and the title it suggests. */
export interface ExtractTarget {
  readonly from: number;
  readonly to: number;
  /** `selection`: the selected text; `section`: a heading and what is under it. */
  readonly kind: 'selection' | 'section';
  readonly title: string;
}

/** The first line of some text, shortened, for a suggested title. */
function firstLine(text: string): string {
  const line = text.split('\n').find((each) => each.trim())?.trim() ?? '';
  return line.length > 80 ? `${line.slice(0, 79).trimEnd()}…` : line;
}

/**
 * What Extract takes (PEN-373): the selection, or with none the section of the heading the caret
 * is under (the heading, then everything to the next heading of its level or higher). Null when
 * there is neither, or the selection is in a table or code.
 */
export function extractTarget(state: EditorState): ExtractTarget | null {
  const { selection, doc } = state;
  if (!selection.empty) {
    const { $from, $to } = selection;
    for (const $pos of [$from, $to]) {
      for (let depth = $pos.depth; depth > 0; depth--) {
        if ($pos.node(depth).type.spec['tableRole'] || $pos.node(depth).type.spec.code) return null;
      }
    }
    const text = doc.textBetween(selection.from, selection.to, '\n', ' ');
    return { from: selection.from, to: selection.to, kind: 'selection', title: firstLine(text) };
  }
  // The top-level block the caret is in, then back to the heading above it.
  const index = selection.$from.index(0);
  let headingIndex = -1;
  for (let at = index; at >= 0; at--) {
    if (doc.child(at).type.name === 'heading') {
      headingIndex = at;
      break;
    }
  }
  if (headingIndex < 0) return null;
  const heading = doc.child(headingIndex);
  const level = Number(heading.attrs['level'] ?? 1);
  let end = headingIndex + 1;
  while (end < doc.childCount) {
    const next = doc.child(end);
    if (next.type.name === 'heading' && Number(next.attrs['level'] ?? 1) <= level) break;
    end += 1;
  }
  let from = 0;
  for (let at = 0; at < headingIndex; at++) from += doc.child(at).nodeSize;
  let to = from;
  for (let at = headingIndex; at < end; at++) to += doc.child(at).nodeSize;
  return { from, to, kind: 'section', title: firstLine(heading.textContent) };
}

/** The range's content as a whole document's JSON (blocks; a few words become a paragraph). */
export function extractedBody(state: EditorState, target: ExtractTarget): unknown {
  const slice = state.doc.slice(target.from, target.to);
  const { schema } = state;
  const blocks: PMNode[] = [];
  const inline: PMNode[] = [];
  const flush = () => {
    if (inline.length > 0) blocks.push(schema.nodes['paragraph']!.create(null, inline.splice(0)));
  };
  // Unwrap the containers the selection only started or ended inside, as copying does.
  let content = slice.content;
  let open = Math.min(slice.openStart, slice.openEnd);
  while (open > 0 && content.childCount === 1 && !content.firstChild!.isTextblock) {
    const only = content.firstChild!;
    if (only.isLeaf || only.type.spec['tableRole']) break;
    content = only.content;
    open -= 1;
  }
  content.forEach((node) => {
    if (node.isInline) inline.push(node);
    else if (node.type.name === 'listItem' || node.type.name === 'taskItem') {
      flush();
      const list = node.type.name === 'taskItem' ? 'taskList' : 'bulletList';
      blocks.push(schema.nodes[list]!.create(null, node));
    } else {
      flush();
      blocks.push(node);
    }
  });
  flush();
  const doc = schema.nodes['doc']!.create(
    null,
    blocks.length > 0 ? blocks : [schema.nodes['paragraph']!.create()],
  );
  return doc.toJSON();
}

/** What Extract leaves where the text was: a link, an embed, or nothing. */
export type LeaveBehind = 'link' | 'embed' | 'nothing';

/**
 * Takes the range out of the note and leaves `leave` to the new note in its place, as one undo
 * step (PEN-373). An embed of a few words splits their paragraph around it.
 */
export function replaceExtracted(
  editor: Editor,
  target: Pick<ExtractTarget, 'from' | 'to'>,
  note: { readonly id: string; readonly title: string },
  leave: LeaveBehind,
): boolean {
  const { state } = editor;
  const { schema } = state;
  const attrs = { noteId: note.id, target: note.title, heading: null, alias: null };
  let tr = state.tr;
  if (leave === 'nothing') {
    tr = tr.delete(target.from, target.to);
  } else if (leave === 'embed') {
    tr = tr.replaceRangeWith(target.from, target.to, schema.nodes['embed']!.create(attrs));
  } else {
    const link = schema.nodes['wikilink']!.create(attrs);
    const $from = state.doc.resolve(target.from);
    const $to = state.doc.resolve(target.to);
    const inOneBlock = $from.sameParent($to) && $from.parent.isTextblock;
    tr = inOneBlock
      ? tr.replaceWith(target.from, target.to, link)
      : tr.replaceRangeWith(
          target.from,
          target.to,
          schema.nodes['paragraph']!.create(null, Fragment.from(link)),
        );
  }
  editor.view.dispatch(tr.scrollIntoView());
  return true;
}

/** A note an unlinked mention may name: its id, its title, and its other names (PEN-365). */
export interface MentionTarget {
  readonly id: string;
  readonly title: string;
  readonly names: readonly string[];
}

const LETTER = /[\p{L}\p{N}]/u;

/** Whole-word, case-ignoring matches of any of `names` in a text node's text. */
function matchesIn(text: string, names: readonly string[]): Array<{ from: number; to: number }> {
  const wanted = names
    .map((name) => name.trim())
    .filter((name) => LETTER.test(name))
    .sort((a, b) => b.length - a.length);
  if (wanted.length === 0) return [];
  const escaped = wanted.map((name) => name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  const pattern = new RegExp(`(?<![\\p{L}\\p{N}])(?:${escaped.join('|')})(?![\\p{L}\\p{N}])`, 'giu');
  const out: Array<{ from: number; to: number }> = [];
  for (const match of text.matchAll(pattern)) {
    out.push({ from: match.index, to: match.index + match[0].length });
  }
  return out;
}

/** Whether text at `pos` may become a link: not in code, a heading's anchor, or a link mark. */
function linkable(doc: PMNode, pos: number, node: PMNode): boolean {
  const $pos = doc.resolve(pos);
  if ($pos.parent.type.spec.code) return false;
  return !node.marks.some((mark) => mark.type.spec.code || mark.type.name === 'link');
}

/** How many times the note's text mentions `target` without linking to it. */
export function countMentions(doc: PMNode, target: MentionTarget): number {
  let count = 0;
  doc.descendants((node, pos) => {
    if (!node.isText) return true;
    if (!linkable(doc, pos, node)) return false;
    count += matchesIn(node.text ?? '', [target.title, ...target.names]).length;
    return false;
  });
  return count;
}

/**
 * Outgoing Links' Link (PEN-373): every unlinked mention of `target` in the note becomes a
 * wikilink to it, the words as written kept as its alias when they differ from its title. One
 * undo step; returns how many it linked.
 */
export function linkMentions(editor: Editor, target: MentionTarget): number {
  const { state } = editor;
  const found: Array<{ from: number; to: number; text: string }> = [];
  state.doc.descendants((node, pos) => {
    if (!node.isText) return true;
    if (!linkable(state.doc, pos, node)) return false;
    const text = node.text ?? '';
    for (const match of matchesIn(text, [target.title, ...target.names])) {
      found.push({ from: pos + match.from, to: pos + match.to, text: text.slice(match.from, match.to) });
    }
    return false;
  });
  if (found.length === 0) return 0;
  const tr = state.tr;
  for (const match of [...found].reverse()) {
    const alias = match.text === target.title ? null : match.text;
    tr.replaceWith(
      match.from,
      match.to,
      state.schema.nodes['wikilink']!.create({
        noteId: target.id,
        target: target.title,
        heading: null,
        alias,
      }),
    );
  }
  editor.view.dispatch(tr);
  return found.length;
}
