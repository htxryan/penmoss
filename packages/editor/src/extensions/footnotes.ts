/**
 * Footnotes in the editor (PEN-362): `[^label]` references, their `[^label]: …` definitions and
 * `^[…]` inline footnotes, core's `footnoteReference`, `footnoteDefinition` and `inlineFootnote`.
 *
 * Numbers are drawn, never stored (core's `indexFootnotes`): a plugin keeps the note's index and
 * hands each reference, inline footnote and definition its number as a node decoration. It reads
 * the note again only when a change touched a footnote, so typing elsewhere costs nothing.
 *
 * A click on a reference goes to its definition (made at the end of the note when it has none);
 * a definition's ↩ goes back to its first reference. Typing `[^` offers the note's footnotes and
 * New Footnote; `[^label]` and `^[text]` typed in full become footnotes, and `[^label]: ` at the
 * start of a line a definition. Insert Footnote adds the next number at the caret and its
 * definition at the end, and puts the caret there, as Obsidian does.
 */
import {
  FOOTNOTE_LABEL,
  footnoteKey,
  indexFootnotes,
  nextFootnoteLabel,
  type FootnoteIndex,
} from '@penmoss/core/footnotes';
import {
  type Editor,
  InputRule,
  Node as TipTapNode,
  mergeAttributes,
  type Range,
} from '@tiptap/core';
import type { Node as PMNode, Slice } from '@tiptap/pm/model';
import {
  Plugin,
  PluginKey,
  Selection,
  TextSelection,
  type EditorState,
  type Transaction,
} from '@tiptap/pm/state';
import { ReplaceStep, ReplaceAroundStep, type Mappable } from '@tiptap/pm/transform';
import {
  Decoration,
  DecorationSet,
  type EditorView,
  type NodeView,
  type ViewMutationRecord,
} from '@tiptap/pm/view';
import { Suggestion, type SuggestionMatch, type SuggestionProps } from '@tiptap/suggestion';
import { isBindingTransaction } from '../collab/binding';
import { revealPosition } from './fold';
import { InlineTextView, editSelectedInlineText } from './inline-text-atom';
import { MENU_FLOATING_UI } from './slash-menu';
import { SuggestionListbox } from './suggestion-listbox';

const FOOTNOTE_TYPES = new Set(['footnoteReference', 'footnoteDefinition', 'inlineFootnote']);

interface FootnoteState {
  readonly index: FootnoteIndex;
  readonly decorations: DecorationSet;
}

const footnoteIndexKey = new PluginKey<FootnoteState>('penmossFootnotes');

/** The spec a footnote node's decoration carries: its number, or null for an unused definition. */
interface NumberSpec {
  readonly footnoteNumber: number | null;
  readonly defined: boolean;
}

/** Each footnote node of `doc` with its number, in document order. */
function footnoteSpecs(
  doc: PMNode,
  index: FootnoteIndex,
): Array<{ readonly pos: number; readonly node: PMNode; readonly spec: NumberSpec }> {
  const out: Array<{ pos: number; node: PMNode; spec: NumberSpec }> = [];
  const definitionNumber = new Map<number, number | null>();
  for (const entry of index.entries) {
    if (entry.label !== null && entry.definition !== null) {
      definitionNumber.set(entry.definition, entry.number);
    }
  }
  doc.descendants((node, pos) => {
    if (!FOOTNOTE_TYPES.has(node.type.name)) return !node.isTextblock || node.childCount > 0;
    if (node.type.name === 'footnoteDefinition') {
      out.push({
        pos,
        node,
        spec: { footnoteNumber: definitionNumber.get(pos) ?? null, defined: true },
      });
    } else {
      const key =
        node.type.name === 'footnoteReference' ? footnoteKey(node.attrs['label'] as string) : null;
      out.push({
        pos,
        node,
        spec: {
          footnoteNumber: index.numbers.get(pos) ?? null,
          defined: key === null || index.defined.has(key),
        },
      });
    }
    return node.type.name === 'footnoteDefinition';
  });
  return out;
}

function decorate(doc: PMNode, index: FootnoteIndex): DecorationSet {
  const decorations = footnoteSpecs(doc, index).map(({ pos, node, spec }) =>
    Decoration.node(
      pos,
      pos + node.nodeSize,
      {
        'data-footnote-number': spec.footnoteNumber === null ? '' : String(spec.footnoteNumber),
      },
      spec,
    ),
  );
  return DecorationSet.create(doc, decorations);
}

/**
 * Draws the footnotes of `doc`, rendered read-only into `container` by the schema (an embed, a
 * link preview), as the editor does: a reference and an inline footnote as their number, one
 * with no definition as written, and a definition with its number before its text. The schema's
 * own rendering writes them as markdown (`[^1]`, `^[…]`), which copied HTML and the clipboard
 * need; on screen it read as source.
 */
export function drawFootnotes(container: HTMLElement, doc: PMNode): void {
  const specs = footnoteSpecs(doc, indexFootnotes(doc));
  const references = specs.filter(({ node }) => node.type.name !== 'footnoteDefinition');
  const definitions = specs.filter(({ node }) => node.type.name === 'footnoteDefinition');
  const owner = container.ownerDocument;
  const refs = container.querySelectorAll<HTMLElement>(
    'sup[data-footnote-ref], sup[data-inline-footnote]',
  );
  refs.forEach((sup, at) => {
    const one = references[at];
    if (!one) return;
    const { node, spec } = one;
    const inline = node.type.name === 'inlineFootnote';
    const label = node.attrs[inline ? 'markdown' : 'label'] as string;
    sup.dataset['state'] = spec.defined ? 'defined' : 'missing';
    sup.textContent =
      spec.defined && spec.footnoteNumber !== null
        ? String(spec.footnoteNumber)
        : inline
          ? '*'
          : `[^${label}]`;
    if (inline) sup.title = label;
  });
  container.querySelectorAll<HTMLElement>('div[data-footnote-def]').forEach((def, at) => {
    const one = definitions[at];
    if (!one) return;
    const label = one.node.attrs['label'] as string;
    const used = one.spec.footnoteNumber !== null;
    def.dataset['state'] = used ? 'used' : 'unused';
    const gutter = owner.createElement('span');
    gutter.className = 'pm-footnote-gutter';
    const number = owner.createElement('span');
    number.className = 'pm-footnote-number';
    number.textContent = used ? `${one.spec.footnoteNumber}.` : `[^${label}]:`;
    gutter.append(number);
    const text = owner.createElement('div');
    text.className = 'pm-footnote-text';
    text.append(...def.childNodes);
    def.append(gutter, text);
  });
}

/** The index after a change that touched no footnote: the same footnotes, moved. */
function mapIndex(index: FootnoteIndex, mapping: Mappable): FootnoteIndex {
  const numbers = new Map<number, number>();
  for (const [pos, number] of index.numbers) numbers.set(mapping.map(pos, 1), number);
  return {
    entries: index.entries.map((entry) => ({
      ...entry,
      definition: entry.definition === null ? null : mapping.map(entry.definition, 1),
      references: entry.references.map((pos) => mapping.map(pos, 1)),
    })),
    numbers,
    defined: index.defined,
  };
}

function build(doc: PMNode): FootnoteState {
  const index = indexFootnotes(doc);
  return { index, decorations: decorate(doc, index) };
}

const sliceHasFootnote = (slice: Slice): boolean => {
  let found = false;
  slice.content.descendants((node) => {
    if (FOOTNOTE_TYPES.has(node.type.name)) found = true;
    return !found;
  });
  return found;
};

/** Whether a change added, removed or moved a footnote, so the numbers must be read again. */
function touchesFootnotes(tr: Transaction): boolean {
  for (let i = 0; i < tr.steps.length; i++) {
    const step = tr.steps[i]!;
    const before = tr.docs[i]!;
    if (!(step instanceof ReplaceStep) && !(step instanceof ReplaceAroundStep)) {
      // An attribute step on a footnote (its label) renumbers; a mark step never does.
      const json = step.toJSON() as { stepType?: string; pos?: number };
      if (json.stepType === 'attr' && typeof json.pos === 'number') {
        const node = before.nodeAt(json.pos);
        if (node && FOOTNOTE_TYPES.has(node.type.name)) return true;
      }
      continue;
    }
    const { from, to, slice } = step as unknown as { from: number; to: number; slice: Slice };
    if (sliceHasFootnote(slice)) return true;
    let removed = false;
    if (to > from) {
      before.nodesBetween(from, to, (node) => {
        if (FOOTNOTE_TYPES.has(node.type.name)) removed = true;
        return !removed;
      });
    }
    if (removed) return true;
    // Text typed into a definition changes its text, which the panel shows.
    const $from = before.resolve(Math.min(from, before.content.size));
    for (let depth = $from.depth; depth > 0; depth--) {
      if ($from.node(depth).type.name === 'footnoteDefinition') return true;
    }
  }
  return false;
}

/** The note's footnotes as the editor shows them (the Footnotes panel reads this). */
export function footnoteIndexOf(state: EditorState): FootnoteIndex | null {
  return footnoteIndexKey.getState(state)?.index ?? null;
}

function numberOf(decorations: readonly Decoration[]): NumberSpec | null {
  for (const decoration of decorations) {
    const spec = decoration.spec as Partial<NumberSpec>;
    if ('footnoteNumber' in spec) return spec as NumberSpec;
  }
  return null;
}

/** Marks a block for a moment, as a heading a link went to is marked. */
function flash(view: EditorView, pos: number): void {
  const dom = view.nodeDOM(pos);
  if (!(dom instanceof HTMLElement)) return;
  dom.classList.remove('pm-heading-target');
  // Restarts the animation when the same block is marked twice.
  void dom.offsetWidth;
  dom.classList.add('pm-heading-target');
  setTimeout(() => dom.classList.remove('pm-heading-target'), 2000);
}

/** Puts the caret at `pos` (into folded content too), scrolls there and focuses the note. */
function goTo(view: EditorView, pos: number, mark: number | null): void {
  revealPosition(view, pos);
  const tr = view.state.tr.setSelection(Selection.near(view.state.doc.resolve(pos)));
  view.dispatch(tr.scrollIntoView());
  if (mark !== null) flash(view, mark);
  view.focus();
}

/** Appends `[^label]:` with an empty paragraph at the end of the note; returns where it starts. */
function appendDefinition(tr: Transaction, label: string): number {
  const schema = tr.doc.type.schema;
  const at = tr.doc.content.size;
  tr.insert(
    at,
    schema.nodes['footnoteDefinition']!.create({ label }, schema.nodes['paragraph']!.create()),
  );
  return at;
}

/**
 * Goes to the definition of the reference `label`. A reference with none gets one at the end of
 * the note, when the note can be edited. Returns whether it went anywhere.
 */
export function goToFootnoteDefinition(view: EditorView, label: string): boolean {
  const key = footnoteKey(label);
  let found = null as number | null;
  view.state.doc.descendants((node, pos) => {
    if (found !== null) return false;
    if (
      node.type.name === 'footnoteDefinition' &&
      footnoteKey(node.attrs['label'] as string) === key
    ) {
      found = pos;
      return false;
    }
    return true;
  });
  if (found !== null) {
    goTo(view, found + 2, found);
    return true;
  }
  if (!view.editable || !FOOTNOTE_LABEL.test(label)) return false;
  const tr = view.state.tr;
  const at = appendDefinition(tr, label);
  tr.setSelection(TextSelection.create(tr.doc, at + 2));
  view.dispatch(tr.scrollIntoView());
  flash(view, at);
  view.focus();
  return true;
}

/** Goes to the first reference of `label` (a definition's ↩). */
export function goToFootnoteReference(view: EditorView, label: string): boolean {
  const key = footnoteKey(label);
  let found = null as number | null;
  view.state.doc.descendants((node, pos) => {
    if (found !== null) return false;
    if (
      node.type.name === 'footnoteReference' &&
      footnoteKey(node.attrs['label'] as string) === key
    ) {
      found = pos;
    }
    return found === null;
  });
  if (found === null) return false;
  goTo(view, found, null);
  const dom = view.nodeDOM(found);
  if (dom instanceof HTMLElement) {
    dom.classList.add('pm-footnote-target');
    setTimeout(() => dom.classList.remove('pm-footnote-target'), 2000);
  }
  return true;
}

/** Goes to a footnote by its place in the note (the Footnotes panel, Android's `showFootnote`). */
export function goToFootnoteAt(view: EditorView, pos: number): boolean {
  const node = view.state.doc.nodeAt(pos);
  if (!node) return false;
  if (node.type.name === 'footnoteDefinition') {
    goTo(view, pos + 2, pos);
    return true;
  }
  if (node.type.name === 'inlineFootnote' || node.type.name === 'footnoteReference') {
    goTo(view, pos, null);
    return true;
  }
  return false;
}

/**
 * Insert Footnote: the next free number at the caret, its definition at the end of the note, and
 * the caret in the definition. In a block comment or code, nothing.
 */
export function insertFootnote(editor: Editor, range?: Range): boolean {
  const { state, view } = editor;
  if (!view.editable) return false;
  const schema = state.schema;
  const type = schema.nodes['footnoteReference'];
  if (!type) return false;
  const label = nextFootnoteLabel(state.doc);
  const tr = state.tr;
  if (range) tr.delete(range.from, range.to);
  const $at = tr.selection.$from;
  if (!$at.parent.inlineContent || $at.parent.type.spec.code) return false;
  tr.replaceSelectionWith(type.create({ label }), false);
  const at = appendDefinition(tr, label);
  tr.setSelection(TextSelection.create(tr.doc, at + 2));
  view.dispatch(tr.scrollIntoView());
  flash(view, at);
  if (!view.hasFocus()) view.focus();
  return true;
}

/** A reference: its number, or `[^label]` while it has no definition. */
class ReferenceView implements NodeView {
  readonly dom: HTMLElement;

  constructor(
    private node: PMNode,
    decorations: readonly Decoration[],
  ) {
    this.dom = document.createElement('sup');
    this.dom.className = 'pm-footnote-ref';
    this.dom.contentEditable = 'false';
    this.dom.dataset['event'] = 'editor.footnote.open';
    this.draw(decorations);
  }

  private draw(decorations: readonly Decoration[]): void {
    const label = this.node.attrs['label'] as string;
    const spec = numberOf(decorations);
    this.dom.dataset['label'] = label;
    this.dom.dataset['state'] = spec?.defined === false ? 'missing' : 'defined';
    const text =
      spec?.defined === false || !spec?.footnoteNumber
        ? `[^${label}]`
        : String(spec.footnoteNumber);
    if (this.dom.textContent !== text) this.dom.textContent = text;
    this.dom.setAttribute(
      'aria-label',
      spec?.defined === false ? `Footnote ${label}, no definition yet` : `Footnote ${text}`,
    );
  }

  update(node: PMNode, decorations: readonly Decoration[]): boolean {
    if (node.type !== this.node.type) return false;
    this.node = node;
    this.draw(decorations);
    return true;
  }

  ignoreMutation(): boolean {
    return true;
  }
}

/** A definition: its number (or label, while unused) and ↩ in a gutter, its text beside. */
class DefinitionView implements NodeView {
  readonly dom: HTMLElement;
  readonly contentDOM: HTMLElement;
  private readonly number: HTMLElement;
  private readonly back: HTMLButtonElement;

  constructor(
    private node: PMNode,
    private readonly view: EditorView,
    decorations: readonly Decoration[],
  ) {
    this.dom = document.createElement('div');
    this.dom.className = 'pm-footnote-def';
    const gutter = document.createElement('span');
    gutter.className = 'pm-footnote-gutter';
    gutter.contentEditable = 'false';
    this.number = document.createElement('span');
    this.number.className = 'pm-footnote-number';
    this.back = document.createElement('button');
    this.back.type = 'button';
    this.back.className = 'pm-footnote-back';
    this.back.textContent = '↩';
    this.back.title = 'Back to Reference';
    this.back.setAttribute('aria-label', 'Back to Reference');
    this.back.dataset['event'] = 'editor.footnote.back';
    this.back.addEventListener('mousedown', (event) => event.preventDefault());
    this.back.addEventListener('click', (event) => {
      event.preventDefault();
      goToFootnoteReference(this.view, this.node.attrs['label'] as string);
    });
    gutter.append(this.number, this.back);
    this.contentDOM = document.createElement('div');
    this.contentDOM.className = 'pm-footnote-text';
    this.dom.append(gutter, this.contentDOM);
    this.draw(decorations);
  }

  private draw(decorations: readonly Decoration[]): void {
    const label = this.node.attrs['label'] as string;
    const spec = numberOf(decorations);
    this.dom.dataset['label'] = label;
    const used = spec?.footnoteNumber != null;
    this.dom.dataset['state'] = used ? 'used' : 'unused';
    this.number.textContent = used ? `${spec.footnoteNumber}.` : `[^${label}]:`;
    this.number.title = used ? `[^${label}]` : 'Not referenced in the note';
    this.back.hidden = !used;
  }

  update(node: PMNode, decorations: readonly Decoration[]): boolean {
    if (node.type !== this.node.type) return false;
    this.node = node;
    this.draw(decorations);
    return true;
  }

  ignoreMutation(mutation: ViewMutationRecord): boolean {
    return !this.contentDOM.contains(mutation.target);
  }

  stopEvent(event: Event): boolean {
    return event.target instanceof Node && this.back.contains(event.target);
  }
}

/** A label typed as `[^label]`: no space, bracket or backslash. */
const LABEL = '[^\\s[\\]\\\\]{1,999}';

export const FootnoteReference = TipTapNode.create({
  name: 'footnoteReference',

  addAttributes() {
    return {
      label: {
        default: '1',
        parseHTML: (element: HTMLElement) => element.getAttribute('data-label') ?? '1',
        renderHTML: (attrs: Record<string, unknown>) => ({
          'data-label': attrs['label'] as string,
        }),
      },
    };
  },

  parseHTML() {
    return [{ tag: 'sup[data-footnote-ref]', priority: 60 }];
  },

  renderHTML({ node, HTMLAttributes }) {
    return [
      'sup',
      mergeAttributes(HTMLAttributes, { 'data-footnote-ref': '', class: 'pm-footnote-ref' }),
      `[^${node.attrs['label'] as string}]`,
    ];
  },

  renderText({ node }) {
    return `[^${node.attrs['label'] as string}]`;
  },

  addNodeView() {
    return ({ node, decorations }) => new ReferenceView(node, decorations);
  },

  addInputRules() {
    return [
      new InputRule({
        // `[^label]` typed in full (the `]` is the key just pressed); not `![^…]`.
        find: new RegExp(`(?:^|[^!\\\\])(\\[\\^(${LABEL})\\])$`),
        handler: ({ state, range, match }) => {
          const [whole, written, label] = match;
          if (!whole || !written || !label) return null;
          const start = range.from + whole.length - written.length;
          state.tr.replaceWith(start, range.to, this.type.create({ label }));
          return undefined;
        },
      }),
    ];
  },

  addProseMirrorPlugins() {
    const editor = this.editor;
    return [footnotePlugin(), footnoteMenuPlugin(editor), definitionTyping()];
  },
});

export const InlineFootnote = TipTapNode.create({
  name: 'inlineFootnote',

  addAttributes() {
    return {
      markdown: {
        default: '',
        parseHTML: (element: HTMLElement) =>
          element.getAttribute('data-markdown') ?? element.textContent ?? '',
        renderHTML: (attrs: Record<string, unknown>) => ({
          'data-markdown': (attrs['markdown'] as string | undefined) ?? '',
        }),
      },
    };
  },

  parseHTML() {
    return [{ tag: 'sup[data-inline-footnote]', priority: 60 }];
  },

  renderHTML({ node, HTMLAttributes }) {
    return [
      'sup',
      mergeAttributes(HTMLAttributes, { 'data-inline-footnote': '', class: 'pm-footnote-ref' }),
      `^[${node.attrs['markdown'] as string}]`,
    ];
  },

  renderText({ node }) {
    return `^[${node.attrs['markdown'] as string}]`;
  },

  addNodeView() {
    return ({ node, view, getPos, editor, decorations }) =>
      new InlineTextView(
        node,
        view,
        getPos,
        {
          attr: 'markdown',
          className: 'pm-inline-footnote',
          label: 'Inline Footnote',
          event: 'editor.footnote.edit',
          clean: (value) => value.replace(/\r?\n/g, ' '),
          draw: (face, text, decorations) => {
            const spec = numberOf(decorations);
            face.textContent = spec?.footnoteNumber ? String(spec.footnoteNumber) : '*';
            face.dataset['markdown'] = text;
            face.setAttribute('aria-label', `Inline footnote: ${text}`);
          },
        },
        decorations,
        editor,
      );
  },

  addKeyboardShortcuts() {
    return { Enter: () => editSelectedInlineText(this.editor.view, ['inlineFootnote']) };
  },

  addInputRules() {
    return [
      new InputRule({
        // `^[text]` typed in full, its text without brackets.
        find: /(?:^|[^\\])(\^\[([^[\]\n]+)\])$/,
        handler: ({ state, range, match }) => {
          const [whole, written, markdown] = match;
          if (!whole || !written || !markdown?.trim()) return null;
          const start = range.from + whole.length - written.length;
          state.tr.replaceWith(start, range.to, this.type.create({ markdown }));
          return undefined;
        },
      }),
    ];
  },
});

export const FootnoteDefinition = TipTapNode.create({
  name: 'footnoteDefinition',

  addAttributes() {
    return {
      label: {
        default: '1',
        parseHTML: (element: HTMLElement) => element.getAttribute('data-label') ?? '1',
        renderHTML: (attrs: Record<string, unknown>) => ({
          'data-label': attrs['label'] as string,
        }),
      },
    };
  },

  parseHTML() {
    return [{ tag: 'div[data-footnote-def]', priority: 60 }];
  },

  renderHTML({ HTMLAttributes }) {
    return [
      'div',
      mergeAttributes(HTMLAttributes, { 'data-footnote-def': '', class: 'pm-footnote-def' }),
      0,
    ];
  },

  addNodeView() {
    return ({ node, view, decorations }) => new DefinitionView(node, view, decorations);
  },

  addKeyboardShortcuts() {
    return {
      // Backspace at the start of an empty definition's first line: it becomes a paragraph.
      Backspace: ({ editor }) => {
        const { $from, empty } = editor.state.selection;
        if (!empty || $from.parentOffset !== 0 || $from.depth < 2) return false;
        const definition = $from.node($from.depth - 1);
        if (definition.type.name !== 'footnoteDefinition' || $from.index($from.depth - 1) !== 0) {
          return false;
        }
        if (definition.textContent) return false;
        const start = $from.before($from.depth - 1);
        const tr = editor.state.tr.replaceWith(
          start,
          start + definition.nodeSize,
          editor.schema.nodes['paragraph']!.create(),
        );
        tr.setSelection(TextSelection.create(tr.doc, start + 1));
        editor.view.dispatch(tr);
        return true;
      },
    };
  },
});

/** The numbering plugin, and clicks on references. */
function footnotePlugin(): Plugin<FootnoteState> {
  return new Plugin<FootnoteState>({
    key: footnoteIndexKey,
    state: {
      init: (_config, state) => build(state.doc),
      apply(tr, value) {
        if (!tr.docChanged) return value;
        if (touchesFootnotes(tr)) return build(tr.doc);
        return {
          index: mapIndex(value.index, tr.mapping),
          decorations: value.decorations.map(tr.mapping, tr.doc),
        };
      },
    },
    props: {
      decorations: (state) => footnoteIndexKey.getState(state)?.decorations ?? null,
      handleClickOn(view, _pos, node, _nodePos, event, direct) {
        if (!direct || node.type.name !== 'footnoteReference' || event.button !== 0) return false;
        event.preventDefault();
        return goToFootnoteDefinition(view, node.attrs['label'] as string);
      },
    },
  });
}

/** `[^label]: ` typed at the start of a line (its `[^label]` already a reference): a definition. */
function definitionTyping(): Plugin {
  return new Plugin({
    key: new PluginKey('penmossFootnoteDefinitionTyping'),
    props: {
      handleTextInput(view, from, to, text) {
        if (text !== ' ' || from !== to) return false;
        const $from = view.state.doc.resolve(from);
        const paragraph = $from.parent;
        if (paragraph.type.name !== 'paragraph' || paragraph.childCount !== 2) return false;
        const [first, second] = [paragraph.child(0), paragraph.child(1)];
        if (first.type.name !== 'footnoteReference' || second.text !== ':') return false;
        if ($from.parentOffset !== paragraph.content.size) return false;
        // Not inside another definition, a list item or a quote: a definition starts a block.
        if ($from.depth !== 1) return false;
        const schema = view.state.schema;
        const start = $from.before();
        const tr = view.state.tr.replaceWith(
          start,
          $from.after(),
          schema.nodes['footnoteDefinition']!.create(
            { label: first.attrs['label'] as string },
            schema.nodes['paragraph']!.create(),
          ),
        );
        tr.setSelection(TextSelection.create(tr.doc, start + 2));
        view.dispatch(tr);
        return true;
      },
    },
  });
}

// ── `[^` completion ─────────────────────────────────────────────────────────────────────────

type FootnoteOption =
  | {
      readonly kind: 'existing';
      readonly label: string;
      readonly number: number | null;
      readonly text: string;
    }
  | { readonly kind: 'new'; readonly label: string };

const footnoteMenuKey = new PluginKey('penmossFootnoteMenu');
const LEAF = String.fromCharCode(0xfffc);

function findFootnoteQuery({
  $position,
}: {
  $position: { parent: PMNode; parentOffset: number; start(): number; pos: number };
}): SuggestionMatch {
  const text = $position.parent.textBetween(0, $position.parentOffset, undefined, LEAF);
  const open = text.lastIndexOf('[^');
  if (open === -1) return null;
  const query = text.slice(open + 2);
  if (/[\s[\]\\]/.test(query) || query.includes(LEAF) || query.length > 40) return null;
  if (text[open - 1] === '!' || text[open - 1] === '\\') return null;
  const from = $position.start() + open;
  return { range: { from, to: $position.pos }, query, text: text.slice(open) };
}

let footnoteMenus = 0;

class FootnoteMenu {
  private readonly listbox: SuggestionListbox<FootnoteOption>;
  private range: Range | null = null;
  private unmount: (() => void) | null = null;

  constructor(private readonly editor: Editor) {
    this.listbox = new SuggestionListbox(editor, {
      id: `pm-footnote-${(footnoteMenus += 1)}`,
      className: 'pm-slash-menu pm-footnote-menu',
      testId: 'footnote-menu',
      label: 'Footnotes',
      event: 'editor.footnote-menu.pick',
      pick: (option) => this.pick(option),
    });
    this.listbox.heading.textContent = 'Footnotes';
  }

  get isOpen(): boolean {
    return this.unmount !== null;
  }

  open(props: SuggestionProps<FootnoteOption, FootnoteOption>): void {
    this.unmount ??= props.mount(this.listbox.element);
    this.listbox.attach();
    this.update(props);
  }

  update(props: SuggestionProps<FootnoteOption, FootnoteOption>): void {
    this.range = props.range;
    const query = props.query.toLowerCase();
    const index = footnoteIndexOf(this.editor.state) ?? indexFootnotes(this.editor.state.doc);
    const existing: FootnoteOption[] = [];
    for (const entry of index.entries) {
      if (entry.label === null) continue;
      if (query && !entry.label.toLowerCase().startsWith(query)) continue;
      existing.push({
        kind: 'existing',
        label: entry.label,
        number: entry.number,
        text: entry.text ?? '',
      });
    }
    const label =
      query && FOOTNOTE_LABEL.test(props.query)
        ? props.query
        : nextFootnoteLabel(this.editor.state.doc);
    const taken = index.entries.some(
      (entry) => entry.label !== null && footnoteKey(entry.label) === footnoteKey(label),
    );
    const options: FootnoteOption[] = taken ? existing : [{ kind: 'new', label }, ...existing];
    this.listbox.show(options, {
      index: 0,
      empty: 'No footnotes',
      key: (_option, at) => String(at),
      fill: (element, option, doc) => {
        const icon = doc.createElement('span');
        icon.className = 'pm-slash-icon';
        icon.setAttribute('aria-hidden', 'true');
        const text = doc.createElement('span');
        text.className = 'pm-slash-label';
        element.append(icon, text);
        const hint = doc.createElement('span');
        hint.className = 'pm-slash-hint pm-link-detail';
        if (option.kind === 'new') {
          icon.textContent = '+';
          text.textContent = 'New Footnote';
          hint.textContent = `[^${option.label}]`;
        } else {
          icon.textContent = option.number === null ? '¹' : String(option.number);
          text.textContent = option.text || `[^${option.label}]`;
          hint.textContent = `[^${option.label}]`;
        }
        element.append(hint);
      },
    });
  }

  close(): void {
    this.unmount?.();
    this.unmount = null;
    this.range = null;
    this.listbox.detach();
  }

  keydown(event: KeyboardEvent): boolean {
    return this.listbox.keydown(event);
  }

  private pick(option: FootnoteOption): void {
    const range = this.range;
    if (!range) return;
    const { state, view } = this.editor;
    const type = state.schema.nodes['footnoteReference']!;
    if (option.kind === 'new') {
      const tr = state.tr.replaceWith(range.from, range.to, type.create({ label: option.label }));
      const at = appendDefinition(tr, option.label);
      tr.setSelection(TextSelection.create(tr.doc, at + 2));
      view.dispatch(tr.scrollIntoView());
      flash(view, at);
    } else {
      const tr = state.tr.replaceWith(range.from, range.to, type.create({ label: option.label }));
      tr.setSelection(TextSelection.create(tr.doc, range.from + 1));
      view.dispatch(tr);
    }
    if (!view.hasFocus()) view.focus();
  }
}

function inCode(state: EditorState): boolean {
  const { $from } = state.selection;
  if ($from.parent.type.spec.code) return true;
  return (state.storedMarks ?? $from.marks()).some((mark) => mark.type.spec.code);
}

function footnoteMenuPlugin(editor: Editor): Plugin {
  let menu: FootnoteMenu | null = null;
  editor.on('destroy', () => menu?.close());
  return Suggestion<FootnoteOption, FootnoteOption>({
    pluginKey: footnoteMenuKey,
    editor,
    floatingUi: MENU_FLOATING_UI,
    char: '[^',
    allowSpaces: false,
    allowedPrefixes: null,
    findSuggestionMatch: findFootnoteQuery,
    decorationClass: 'pm-footnote-query',
    allow: ({ state }) => !inCode(state),
    shouldShow: ({ transaction }) => menu?.isOpen === true || !isBindingTransaction(transaction),
    command: () => undefined,
    render: () => ({
      onStart: (props) => {
        menu ??= new FootnoteMenu(editor);
        menu.open(props);
      },
      onUpdate: (props) => menu?.update(props),
      onKeyDown: ({ event }) => menu?.keydown(event) ?? false,
      onExit: () => menu?.close(),
    }),
  });
}
