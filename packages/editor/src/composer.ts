/**
 * Templates and Note Composer in the editor (PEN-363, PEN-373), shared by the Mac app, the web and
 * Android's editor page: putting a filled template in at the caret, finding what Extract to New
 * Note takes, leaving a link or embed in its place, and turning unlinked mentions into links.
 * Each change is one transaction, so one undo step.
 */
import { footnoteKey } from '@penmoss/core/footnotes';
import { mentionPattern } from '@penmoss/core/whole-word';
import type { Editor } from '@tiptap/core';
import { Fragment, Slice, type Node as PMNode, type Schema } from '@tiptap/pm/model';
import { TextSelection, type EditorState, type Transaction } from '@tiptap/pm/state';
import { isBaseEmbedTarget } from './extensions/base-embed';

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
function bodySlice(schema: Schema, body: unknown): Slice | null {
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
  const line =
    text
      .split('\n')
      .find((each) => each.trim())
      ?.trim() ?? '';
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

/** The footnote labels (as keys) a node refers to, its own and what is in it. */
function footnoteRefs(node: PMNode, out: string[] = []): string[] {
  if (node.type.name === 'footnoteReference') out.push(footnoteKey(String(node.attrs['label'])));
  node.forEach((child) => void footnoteRefs(child, out));
  return out;
}

/** What Extract does with the note's footnotes, so each side keeps those it refers to. */
interface FootnotePlan {
  /** Definitions elsewhere in the note that the extracted text refers to: they go with it. */
  readonly bring: readonly PMNode[];
  /** Definitions in the extracted text that the rest of the note refers to: it keeps them too. */
  readonly keep: readonly PMNode[];
  /** Definitions only the extracted text referred to: they leave the note with it. */
  readonly drop: ReadonlyArray<{ readonly from: number; readonly to: number }>;
}

function footnotePlan(doc: PMNode, target: Pick<ExtractTarget, 'from' | 'to'>): FootnotePlan {
  // The first definition of a label is the one markdown uses.
  const definitions = new Map<string, { node: PMNode; pos: number; taken: boolean }>();
  const taken = (pos: number, node: PMNode) =>
    pos >= target.from && pos + node.nodeSize <= target.to;
  const inside: string[] = [];
  const outside: string[] = [];
  doc.descendants((node, pos) => {
    if (node.type.name === 'footnoteDefinition') {
      const key = footnoteKey(String(node.attrs['label']));
      if (!definitions.has(key)) definitions.set(key, { node, pos, taken: taken(pos, node) });
      if (taken(pos, node)) inside.push(...footnoteRefs(node));
      return false;
    }
    if (node.type.name === 'footnoteReference') {
      (taken(pos, node) ? inside : outside).push(footnoteKey(String(node.attrs['label'])));
    }
    return true;
  });
  // A footnote's own text may refer to another.
  const reach = (from: readonly string[]) => {
    const found = new Set<string>();
    const queue = [...from];
    for (let key = queue.pop(); key !== undefined; key = queue.pop()) {
      const definition = definitions.get(key);
      if (!definition || found.has(key)) continue;
      found.add(key);
      queue.push(...footnoteRefs(definition.node));
    }
    return found;
  };
  const wanted = reach(inside);
  const needed = reach(outside);
  const bring: PMNode[] = [];
  const keep: PMNode[] = [];
  const drop: Array<{ from: number; to: number }> = [];
  for (const [key, { node, pos, taken: goes }] of definitions) {
    if (goes) {
      if (needed.has(key)) keep.push(node);
    } else if (wanted.has(key)) {
      bring.push(node);
      const wholeBlock = doc.resolve(pos).depth === 0 && (pos >= target.to || pos < target.from);
      if (!needed.has(key) && wholeBlock) drop.push({ from: pos, to: pos + node.nodeSize });
    }
  }
  return { bring, keep, drop };
}

/**
 * The range's content as a whole document's JSON (blocks; a few words become a paragraph), with
 * the definitions of the footnotes it refers to.
 */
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
  blocks.push(...footnotePlan(state.doc, target).bring);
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
 * step (PEN-373). An embed of a few words splits their paragraph around it. A footnote the rest
 * of the note still refers to stays defined in it, at its end; one only the range referred to
 * goes.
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
  const { keep, drop } = footnotePlan(state.doc, target);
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
  for (const { from, to } of drop) tr = tr.delete(tr.mapping.map(from, 1), tr.mapping.map(to, -1));
  if (keep.length > 0) tr = tr.insert(tr.doc.content.size, keep);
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
  const pattern = mentionPattern(names, 'giu');
  if (!pattern) return [];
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
      found.push({
        from: pos + match.from,
        to: pos + match.to,
        text: text.slice(match.from, match.to),
      });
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

/** A note this one links to or embeds (PEN-373): unresolved links have no `noteId`. */
interface OutgoingLink {
  readonly noteId: string | null;
  readonly target: string;
  readonly count: number;
}

/** Another note this one names without linking to it, and how many times. */
interface OutgoingMention {
  readonly id: string;
  readonly title: string;
  readonly count: number;
}

export interface Outgoing {
  readonly links: readonly OutgoingLink[];
  readonly mentions: readonly OutgoingMention[];
}

/**
 * Every note's names (PEN-373). A note's text is matched against the names whose words it holds,
 * not all of them: one pattern of 50,000 titles held the page for 0.4 s each time the Links panel
 * was read.
 */
export interface MentionMatcher {
  readonly byName: ReadonlyMap<string, readonly MentionTarget[]>;
  /** The names by the first word of each, as `wordKey` writes it. */
  readonly byFirstWord: ReadonlyMap<string, ReadonlySet<string>>;
}

/** Whole words, as `mentionPattern` bounds them. */
const WORDS = /[\p{L}\p{N}_]+/gu;
/** A word in one case, whichever letters it was written with (`ſ` is an `s`, `ς` a `σ`). */
const wordKey = (word: string) => word.toLowerCase().toUpperCase();

/** The names of `matcher` that `texts` may hold: those whose every word is a word of them. */
function namesFor(matcher: MentionMatcher, texts: readonly string[]): string[] {
  const words = new Set<string>();
  for (const text of texts) {
    for (const [word] of text.matchAll(WORDS)) words.add(wordKey(word));
  }
  const names: string[] = [];
  for (const word of words) {
    for (const name of matcher.byFirstWord.get(word) ?? []) {
      if (name.match(WORDS)!.every((each) => words.has(wordKey(each)))) names.push(name);
    }
  }
  return names;
}

/** Each target's names as they are matched, and the first word of each: a target never changes. */
const matched = new WeakMap<MentionTarget, ReadonlyArray<readonly [name: string, first: string]>>();

function matchedNames(target: MentionTarget) {
  let known = matched.get(target);
  if (!known) {
    const names = new Set(
      [target.title, ...target.names]
        .map((name) => name.trim())
        .filter((name) => LETTER.test(name))
        .map((name) => name.toLocaleLowerCase()),
    );
    known = [...names].map((name) => [name, wordKey(name.match(WORDS)![0])] as const);
    matched.set(target, known);
  }
  return known;
}

export function mentionMatcher(targets: readonly MentionTarget[]): MentionMatcher {
  return new MentionNames().change(targets, []);
}

/**
 * A `MentionMatcher` kept as notes come, go and are renamed: made afresh, one of 50,000 notes took
 * 0.14 s after each new title.
 */
export class MentionNames {
  private readonly byName = new Map<string, MentionTarget[]>();
  private readonly byFirstWord = new Map<string, Set<string>>();

  /** The matcher once `added` are in and `removed` (each a target added before) are out. */
  change(added: Iterable<MentionTarget>, removed: Iterable<MentionTarget>): MentionMatcher {
    for (const target of removed) {
      for (const [name, first] of matchedNames(target)) {
        const others = (this.byName.get(name) ?? []).filter((each) => each !== target);
        if (others.length > 0) {
          this.byName.set(name, others);
          continue;
        }
        this.byName.delete(name);
        const names = this.byFirstWord.get(first);
        names?.delete(name);
        if (names?.size === 0) this.byFirstWord.delete(first);
      }
    }
    for (const target of added) {
      for (const [name, first] of matchedNames(target)) {
        const same = this.byName.get(name);
        if (same) {
          same.push(target);
          continue;
        }
        this.byName.set(name, [target]);
        const names = this.byFirstWord.get(first);
        if (names) names.add(name);
        else this.byFirstWord.set(first, new Set([name]));
      }
    }
    // A new object each time, so what is worked out from it is worked out again.
    return { byName: this.byName, byFirstWord: this.byFirstWord };
  }
}

/**
 * The Links panel's Outgoing Links (PEN-373): the notes `doc` links to or embeds, in the order
 * they first appear, then the other notes it names without a link (titles and aliases, whole
 * words, ignoring case; not in code), most mentioned first. The note itself and notes it
 * already links to are left out of the mentions.
 */
export function outgoingOf(doc: PMNode, selfId: string, matcher: MentionMatcher): Outgoing {
  const links = new Map<string, { noteId: string | null; target: string; count: number }>();
  const counts = new Map<string, { target: MentionTarget; count: number }>();
  const texts: string[] = [];
  doc.descendants((node, pos) => {
    if (node.type.name === 'wikilink' || node.type.name === 'embed') {
      const noteId = (node.attrs['noteId'] as string | null) ?? null;
      const target = String(node.attrs['target'] ?? '');
      if (node.type.name === 'embed' && isBaseEmbedTarget(target)) return false;
      const key = noteId ?? `?${target.toLocaleLowerCase()}`;
      const entry = links.get(key);
      if (entry) entry.count++;
      else links.set(key, { noteId, target, count: 1 });
      return false;
    }
    if (!node.isText) return true;
    if (linkable(doc, pos, node)) texts.push(node.text ?? '');
    return false;
  });
  const pattern = mentionPattern(namesFor(matcher, texts), 'giu');
  for (const text of pattern ? texts : []) {
    for (const match of text.matchAll(pattern!)) {
      for (const target of matcher.byName.get(match[0].toLocaleLowerCase()) ?? []) {
        const entry = counts.get(target.id);
        if (entry) entry.count++;
        else counts.set(target.id, { target, count: 1 });
      }
    }
  }
  const linked = new Set([...links.values()].map((link) => link.noteId));
  const mentions = [...counts.values()]
    .filter(({ target }) => target.id !== selfId && !linked.has(target.id))
    .map(({ target, count }) => ({ id: target.id, title: target.title, count }))
    .sort((a, b) => b.count - a.count || a.title.localeCompare(b.title));
  return { links: [...links.values()].filter((link) => link.noteId !== selfId), mentions };
}

/**
 * Outgoing Links' Create (PEN-373): points every unresolved link or embed of `target` (ignoring
 * case) at the note just made for it, in one step. Returns how many it pointed.
 */
export function pointLinks(editor: Editor, target: string, noteId: string): number {
  const wanted = target.trim().toLocaleLowerCase();
  const tr = editor.state.tr;
  editor.state.doc.descendants((node, pos) => {
    if (node.type.name !== 'wikilink' && node.type.name !== 'embed') return true;
    if (node.attrs['noteId']) return false;
    if (
      String(node.attrs['target'] ?? '')
        .trim()
        .toLocaleLowerCase() !== wanted
    )
      return false;
    tr.setNodeMarkup(pos, undefined, { ...node.attrs, noteId });
    return false;
  });
  if (!tr.docChanged) return 0;
  editor.view.dispatch(tr);
  return tr.steps.length;
}
