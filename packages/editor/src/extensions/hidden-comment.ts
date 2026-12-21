/**
 * Hidden comments (PEN-366): Obsidian's `%%…%%`, for notes to yourself that the note's readers
 * never see. Called Hidden Comments in the app so they are never confused with Comments
 * (threads, T48). The model is core's `hiddenComment` (an inline atom holding its text) and
 * `commentBlock` (a code-like block of lines), both kept as written.
 *
 * While editing they show muted, between faint `%%`; embeds and hover previews leave them out
 * (CSS on `.pm-embed-content`). An inline one edits in place in a small field; a block edits
 * like a code block. Typing `%%text%%` makes an inline one, `%%` then Enter or space on an empty
 * line a block. Toggle Hidden Comment wraps the selection (its blocks' markdown, for a block)
 * or unwraps the comment at the caret.
 */
import { bestEffort } from '@penmoss/core/best-effort';
import { type Editor, InputRule, Node as TipTapNode, mergeAttributes } from '@tiptap/core';
import { Fragment, type Node as PMNode, type Schema } from '@tiptap/pm/model';
import { NodeSelection, TextSelection, type EditorState, type Transaction } from '@tiptap/pm/state';
import { readyCodec } from '../clipboard/markdown';
import { InlineTextView, editInlineTextAt, editSelectedInlineText } from './inline-text-atom';

/** A comment's text as it can be stored: no `%%` inside, no `%` at its ends (core writes it). */
function cleanCommentText(value: string): string {
  let text = value.replace(/\r\n?/g, '\n');
  while (text.includes('%%')) text = text.replace('%%', '%');
  return text.replace(/^%+|%+$/g, '');
}

const textOf = (attrs: Record<string, unknown>): string =>
  typeof attrs['text'] === 'string' ? attrs['text'] : '';

export const HiddenComment = TipTapNode.create({
  name: 'hiddenComment',

  addAttributes() {
    return {
      text: {
        default: '',
        parseHTML: (element: HTMLElement) =>
          element.getAttribute('data-text') ?? element.textContent ?? '',
        renderHTML: (attrs: Record<string, unknown>) => ({ 'data-text': textOf(attrs) }),
      },
    };
  },

  parseHTML() {
    return [{ tag: 'span[data-hidden-comment]', priority: 60 }];
  },

  renderHTML({ node, HTMLAttributes }) {
    return [
      'span',
      mergeAttributes(HTMLAttributes, { 'data-hidden-comment': '', class: 'pm-hidden-comment' }),
      textOf(node.attrs),
    ];
  },

  renderText({ node }) {
    return `%%${textOf(node.attrs)}%%`;
  },

  addNodeView() {
    return ({ node, view, getPos, editor, decorations }) =>
      new InlineTextView(
        node,
        view,
        getPos,
        {
          attr: 'text',
          className: 'pm-hidden-comment',
          label: 'Hidden Comment',
          event: 'editor.hidden-comment.edit',
          clean: cleanCommentText,
          draw: (face, text) => {
            face.textContent = text || ' ';
            face.title = 'Hidden Comment: only shown while editing';
          },
        },
        decorations,
        editor,
      );
  },

  addKeyboardShortcuts() {
    return {
      Enter: () => editSelectedInlineText(this.editor.view, ['hiddenComment']),
    };
  },

  addInputRules() {
    return [
      new InputRule({
        // `%%text%%` typed in full: the closing `%` is the key just pressed.
        find: /(?:^|[^%])(%%([^%\n]+)%%)$/,
        handler: ({ state, range, match }) => {
          const [whole, comment, text] = match;
          if (!whole || !comment || !text?.trim()) return null;
          const start = range.from + whole.length - comment.length;
          state.tr.replaceWith(start, range.to, this.type.create({ text }));
          return undefined;
        },
      }),
    ];
  },
});

export const CommentBlock = TipTapNode.create({
  name: 'commentBlock',

  parseHTML() {
    return [
      { tag: 'pre[data-comment-block]', preserveWhitespace: 'full', priority: 61 },
      // A copy's (clipboard/copy.ts): its text in an attribute, so other apps show nothing.
      {
        tag: 'div[data-comment-block]',
        priority: 61,
        getContent: (dom, schema) => {
          const text = (dom as Element).getAttribute('data-text') ?? '';
          return text ? Fragment.from(schema.text(text)) : Fragment.empty;
        },
      },
    ];
  },

  renderHTML({ HTMLAttributes }) {
    return [
      'pre',
      mergeAttributes(HTMLAttributes, {
        'data-comment-block': '',
        class: 'pm-comment-block',
        spellcheck: 'false',
      }),
      ['code', 0],
    ];
  },

  addKeyboardShortcuts() {
    return {
      // `%%` alone on a line, then Enter, opens a block comment there.
      Enter: ({ editor }) => blockFromMarkers(editor),
      // Backspace at the start of an empty block comment turns it back into a paragraph.
      Backspace: ({ editor }) => {
        const { $from, empty } = editor.state.selection;
        if (!empty || $from.parent.type.name !== 'commentBlock') return false;
        if ($from.parentOffset !== 0 || $from.parent.textContent) return false;
        return editor.commands.setNode('paragraph');
      },
    };
  },
});

/** Enter in a paragraph of just `%%`: it becomes an empty block comment, the caret in it. */
function blockFromMarkers(editor: Editor): boolean {
  const { $from, empty } = editor.state.selection;
  if (!empty || $from.parent.type.name !== 'paragraph' || $from.parent.textContent !== '%%') {
    return false;
  }
  const type = editor.schema.nodes['commentBlock'];
  if (!type) return false;
  const tr = editor.state.tr.replaceWith($from.before(), $from.after(), type.create());
  tr.setSelection(TextSelection.create(tr.doc, $from.before() + 1));
  editor.view.dispatch(tr);
  return true;
}

/** The markdown of `blocks`, by the codec when it has loaded, else their text. */
function blocksMarkdown(blocks: Fragment): string {
  const codec = readyCodec();
  if (codec) {
    const markdown = bestEffort(() => {
      const doc = codec.schema.nodeFromJSON({
        type: 'doc',
        content: (blocks.toJSON() as unknown[] | null) ?? [],
      });
      return codec.serializeMarkdown({ frontmatter: null, doc }).replace(/\n$/, '');
    });
    if (markdown !== undefined) return markdown;
  }
  const parts: string[] = [];
  blocks.forEach((block) => parts.push(block.textContent));
  return parts.join('\n\n');
}

/** The blocks `markdown` reads as, by the codec when it has loaded, else paragraphs of its lines. */
function markdownBlocks(schema: Schema, markdown: string): PMNode[] {
  const codec = readyCodec();
  if (codec) {
    const blocks = bestEffort(() => {
      const { doc } = codec.parseMarkdown(markdown);
      const out: PMNode[] = [];
      doc.forEach((block) => out.push(schema.nodeFromJSON(block.toJSON())));
      return out;
    });
    if (blocks && blocks.length > 0) return blocks;
  }
  return markdown
    .split(/\n{2,}/)
    .map((part) => schema.nodes['paragraph']!.create(null, part ? schema.text(part) : null));
}

/** The block comment the selection is in, with its position, or null. */
function commentBlockAt(state: EditorState): { pos: number; node: PMNode } | null {
  const { selection } = state;
  if (selection instanceof NodeSelection && selection.node.type.name === 'commentBlock') {
    return { pos: selection.from, node: selection.node };
  }
  const { $from } = selection;
  for (let depth = $from.depth; depth > 0; depth--) {
    const node = $from.node(depth);
    if (node.type.name === 'commentBlock') return { pos: $from.before(depth), node };
  }
  return null;
}

/**
 * Toggle Hidden Comment: unwraps the comment at the selection, or makes one of it. A selection
 * inside one paragraph becomes an inline comment of its text; one across blocks, a block comment
 * of their markdown. With nothing selected, a new inline comment opens its field.
 */
export function toggleHiddenComment(editor: Editor): boolean {
  const { state, view } = editor;
  if (!view.editable) return false;
  const { selection, schema } = state;
  const inline = schema.nodes['hiddenComment'];
  const block = schema.nodes['commentBlock'];
  if (!inline || !block) return false;

  if (selection instanceof NodeSelection && selection.node.type === inline) {
    const text = selection.node.attrs['text'] as string;
    const tr = state.tr.replaceWith(
      selection.from,
      selection.to,
      text ? schema.text(text) : Fragment.empty,
    );
    tr.setSelection(TextSelection.create(tr.doc, selection.from, selection.from + text.length));
    view.dispatch(tr);
    return true;
  }
  const around = commentBlockAt(state);
  if (around) {
    const blocks = markdownBlocks(schema, around.node.textContent);
    view.dispatch(state.tr.replaceWith(around.pos, around.pos + around.node.nodeSize, blocks));
    return true;
  }

  const { $from, $to, empty } = selection;
  if (empty) {
    if (!$from.parent.inlineContent || $from.parent.type.spec.code) return false;
    const at = $from.pos;
    const tr = state.tr.insert(at, inline.create({ text: '' }));
    tr.setSelection(NodeSelection.create(tr.doc, at));
    view.dispatch(tr);
    editInlineTextAt(view, at);
    return true;
  }
  if ($from.sameParent($to) && $from.parent.inlineContent && !$from.parent.type.spec.code) {
    const text = cleanCommentText(
      state.doc.textBetween($from.pos, $to.pos, '\n', (leaf) =>
        leaf.type.name === 'hiddenComment'
          ? (leaf.attrs['text'] as string)
          : leaf.textContent || '',
      ),
    );
    if (!text.trim()) return false;
    view.dispatch(state.tr.replaceWith($from.pos, $to.pos, inline.create({ text })));
    return true;
  }
  // Across blocks: the whole top-level blocks the selection touches become one block comment.
  const range = $from.blockRange($to);
  if (!range) return false;
  const content = state.doc.slice(range.start, range.end).content;
  const markdown = blocksMarkdown(content);
  const tr: Transaction = state.tr.replaceWith(
    range.start,
    range.end,
    block.create(null, markdown ? schema.text(markdown) : null),
  );
  view.dispatch(tr);
  return true;
}
