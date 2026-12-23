/**
 * Code blocks (T9): fenced code with a language picker, a copy button,
 * Tab/Shift-Tab indenting and lazily loaded highlighting (code-highlight.ts).
 * The model is core's `codeBlock` (`language`, `meta`); `noteExtensions()`
 * aligns it with core (A9).
 */
import { LIST_ITEM_TYPES } from '@penmoss/core/doc-json';
import { Extension, InputRule, textblockTypeInputRule } from '@tiptap/core';
import { CodeBlock, type CodeBlockOptions } from '@tiptap/extension-code-block';
import type { Node as PMNode, NodeType } from '@tiptap/pm/model';
import { TextSelection, type Command, type EditorState, type Transaction } from '@tiptap/pm/state';
import type { EditorView, NodeView, ViewMutationRecord } from '@tiptap/pm/view';
import { codeBlockKey } from '../block-keys';
import { copyText, type NativeClipboardWriter } from '../clipboard/copy';
import { codeHighlightPlugin } from './code-highlight';
import { CODE_LANGUAGES, resolveLanguage } from './highlight';
import { REVEAL_EVENT } from './hidden-content';
import { BaseEmbedPanel, type BaseEmbedServices } from './base-embed';
import { codeBlockFor, CodePreview, type CodeBlockRenderers } from './code-preview';
import { codeBlockRenderers, type PluginEditorServices } from './plugin-suggest';

/** One indent step inside code. */
const CODE_INDENT = '  ';

/** ``` or ~~~, an optional language (`c++`, `objective-c`, `c#` included), then space or Enter. */
const BACKTICK_FENCE = /^```([\w+#.-]*)[\s\n]$/;
const TILDE_FENCE = /^~~~([\w+#.-]*)[\s\n]$/;

/**
 * Whether the caret is in a list item's own line (its first paragraph), which a code block can't
 * replace: a list item starts with text (PEN-336).
 */
export function inListItemLine(state: EditorState): boolean {
  const { $from } = state.selection;
  return (
    $from.parent.type.name === 'paragraph' &&
    $from.depth >= 2 &&
    LIST_ITEM_TYPES.has($from.node(-1).type.name) &&
    $from.index(-1) === 0
  );
}

/**
 * A code block in a list item (PEN-336): after the item's line, inside the item. An empty item
 * after another (Enter, then ```) gives its place up: the code block goes in the item above, so
 * the list goes on after it. The caret goes inside the code block. False outside a list item's
 * line.
 */
export function codeBlockInListItem(
  tr: Transaction,
  type: NodeType,
  attrs: Record<string, unknown>,
): boolean {
  const { $from } = tr.selection;
  if (
    $from.parent.type.name !== 'paragraph' ||
    $from.depth < 2 ||
    !LIST_ITEM_TYPES.has($from.node(-1).type.name) ||
    $from.index(-1) !== 0
  ) {
    return false;
  }
  const code = type.create(attrs);
  const item = $from.node(-1);
  if ($from.parent.content.size === 0 && item.childCount === 1 && $from.index(-2) > 0) {
    const itemStart = $from.before(-1);
    tr.delete(itemStart, $from.after(-1));
    // The item above ends where this one started: the code block is its last child.
    tr.insert(itemStart - 1, code);
    tr.setSelection(TextSelection.create(tr.doc, itemStart));
  } else {
    const at = $from.after();
    tr.insert(at, code);
    tr.setSelection(TextSelection.create(tr.doc, at + 1));
  }
  tr.scrollIntoView();
  return true;
}

/**
 * Enter on an empty line just after a code block in a list item (PEN-336): the next item, so a
 * list goes on after a step's code, where ProseMirror would end the list.
 */
const nextItemAfterCode: Command = (state, dispatch) => {
  const { $from, empty } = state.selection;
  if (!empty || $from.parent.type.name !== 'paragraph' || $from.parent.content.size > 0) {
    return false;
  }
  if ($from.depth < 2 || !LIST_ITEM_TYPES.has($from.node(-1).type.name)) return false;
  const item = $from.node(-1);
  const index = $from.index(-1);
  if (index === 0 || index !== item.childCount - 1) return false;
  if (item.child(index - 1).type.name !== 'codeBlock') return false;
  if (!dispatch) return true;
  const next = item.type.createAndFill();
  if (!next) return false;
  const tr = state.tr.delete($from.before(), $from.after());
  const at = tr.mapping.map($from.after(-1));
  tr.insert(at, next);
  tr.setSelection(TextSelection.create(tr.doc, at + 2));
  dispatch(tr.scrollIntoView());
  return true;
};

/** ``` or ~~~ typed on a list item's line (PEN-336): its code block goes in the item. */
function listItemFence(find: RegExp, type: NodeType): InputRule {
  return new InputRule({
    find,
    handler: ({ state, range, match }) => {
      if (!inListItemLine(state)) return null;
      const tr = state.tr.delete(range.from, range.to);
      codeBlockInListItem(tr, type, { language: match[1] || null });
      return undefined;
    },
  });
}

/** Line start offsets (within the block's text) of the lines a selection touches. */
function touchedLineStarts(text: string, from: number, to: number): number[] {
  const starts = [text.lastIndexOf('\n', from - 1) + 1];
  for (
    let at = text.indexOf('\n', starts[0]);
    at !== -1 && at < to;
    at = text.indexOf('\n', at + 1)
  ) {
    // A selection that ends at the very start of a line does not take that line along.
    if (at + 1 < to || from === to) starts.push(at + 1);
  }
  return starts;
}

/**
 * Tab and Shift-Tab inside a code block. Tab with a caret inserts an indent;
 * with a selection it indents every touched line. Shift-Tab removes up to one
 * indent (or one tab character) from every touched line.
 */
export function indentCode(direction: 'in' | 'out'): Command {
  return (state: EditorState, dispatch) => {
    const { $from, $to, empty } = state.selection;
    if ($from.parent.type.name !== 'codeBlock' || !$from.sameParent($to)) return false;
    if (!dispatch) return true;
    const start = $from.start();
    if (direction === 'in' && empty) {
      dispatch(state.tr.insertText(CODE_INDENT).scrollIntoView());
      return true;
    }
    const text = $from.parent.textContent;
    const tr = state.tr;
    const lines = touchedLineStarts(text, $from.parentOffset, $to.parentOffset);
    for (const line of lines.reverse()) {
      const pos = start + line;
      if (direction === 'in') {
        tr.insertText(CODE_INDENT, pos);
      } else {
        const lead = /^(?: {1,2}|\t)/.exec(text.slice(line))?.[0].length ?? 0;
        if (lead) tr.delete(pos, pos + lead);
      }
    }
    if (tr.docChanged) dispatch(tr.scrollIntoView());
    return true;
  };
}

const BASE = 'base';

/** Whether a code block is a base (PEN-375): ```` ```base ```` holds a base's YAML. */
export const isBaseBlock = (language: unknown): boolean =>
  typeof language === 'string' && language.trim().toLowerCase() === BASE;

function languageOptions(select: HTMLSelectElement, renderers: CodeBlockRenderers | undefined) {
  const add = (value: string, label: string) => {
    const option = document.createElement('option');
    option.value = value;
    option.textContent = label;
    select.append(option);
  };
  add('', 'Plain Text');
  for (const lang of CODE_LANGUAGES) add(lang.fence, lang.label);
  // The plugins' code blocks (PEN-389), such as Mermaid's diagrams, while they're on.
  for (const block of renderers?.codeBlocks() ?? []) add(block.language, block.title);
  add(BASE, 'Base');
}

/**
 * The picker value for a node's language: a listed language, a plugin's, or the name as written.
 */
function pickerValue(language: string | null, renderers: CodeBlockRenderers | undefined): string {
  if (!language) return '';
  const drawn = codeBlockFor(renderers, language);
  if (drawn) return drawn.language;
  if (isBaseBlock(language)) return BASE;
  return resolveLanguage(language)?.fence ?? language;
}

/** The name the picker shows for a language, where there is no picker (a block only read). */
export function codeLanguageLabel(
  language: string | null,
  renderers: CodeBlockRenderers | undefined,
): string {
  if (!language) return 'Plain Text';
  if (isBaseBlock(language)) return 'Base';
  return codeBlockFor(renderers, language)?.title ?? resolveLanguage(language)?.label ?? language;
}

/** A code block's Copy button, which says so for a moment once `copy` has run. */
export function copyCodeButton(doc: Document, copy: () => Promise<boolean>): HTMLButtonElement {
  const button = doc.createElement('button');
  button.type = 'button';
  button.className = 'pm-code-copy';
  button.textContent = 'Copy';
  button.setAttribute('aria-label', 'Copy Code');
  button.dataset['event'] = 'editor.code.copy';
  let timer: ReturnType<typeof setTimeout> | null = null;
  button.addEventListener('click', () => {
    void copy().then((ok) => {
      button.textContent = ok ? 'Copied' : 'Copy failed';
      if (timer !== null) clearTimeout(timer);
      timer = setTimeout(() => (button.textContent = 'Copy'), 1500);
    });
  });
  return button;
}

/**
 * The code block's DOM: a toolbar (language picker, copy button) above
 * `<pre><code>`, plus the picture of a block a plugin draws (PEN-389). Rendering never
 * writes to the document; only the picker does, when the user changes it.
 */
class CodeBlockView implements NodeView {
  readonly dom: HTMLElement;
  readonly contentDOM: HTMLElement;
  private readonly select: HTMLSelectElement;
  private diagram: CodePreview | null = null;
  private readonly actions: HTMLElement;
  /** Stops following the plugins that draw code blocks (PEN-389). */
  private readonly offPlugins: (() => void) | null;
  /** A base block's view (PEN-375), and its Edit/Preview toggle. */
  private readonly base: { panel: BaseEmbedPanel; toggle: HTMLButtonElement } | null = null;

  constructor(
    private node: PMNode,
    private readonly view: EditorView,
    private readonly getPos: () => number | undefined,
    private readonly bases?: BaseEmbedServices,
    private readonly renderers?: CodeBlockRenderers,
    private readonly nativeClipboard?: NativeClipboardWriter,
  ) {
    this.dom = document.createElement('div');
    this.dom.className = 'pm-code-block';

    const toolbar = document.createElement('div');
    toolbar.className = 'pm-code-toolbar';
    toolbar.contentEditable = 'false';

    this.select = document.createElement('select');
    // The shared select's small, quiet look (T51 item 13, A941; styles.css `.pm-select`).
    this.select.className = 'pm-code-language pm-select pm-select-sm pm-select-quiet';
    this.select.setAttribute('aria-label', 'Code block language');
    this.select.dataset['event'] = 'editor.code.language';
    languageOptions(this.select, renderers);
    this.select.addEventListener('change', () => this.setLanguage(this.select.value || null));

    const actions = document.createElement('div');
    actions.className = 'pm-code-actions';
    actions.append(
      copyCodeButton(document, () =>
        copyText(this.dom.ownerDocument, this.node.textContent, this.nativeClipboard),
      ),
    );
    this.actions = actions;
    toolbar.append(this.select, actions);

    const pre = document.createElement('pre');
    this.contentDOM = document.createElement('code');
    pre.append(this.contentDOM);
    this.dom.append(toolbar, pre);
    // A plugin's picture (PEN-389): a language change rebuilds the view (update()); the plugin
    // turned on or off adds or takes away the picture here, with nothing written to the note.
    this.dom.addEventListener(REVEAL_EVENT, () => this.diagram?.showSource());
    this.syncPicture();
    this.offPlugins = renderers?.subscribe(() => this.followPlugins()) ?? null;
    if (this.bases && isBaseBlock(node.attrs['language'])) {
      const panel = new BaseEmbedPanel(this.dom.ownerDocument, this.bases, {
        yaml: node.textContent,
        view: null,
      });
      const toggle = document.createElement('button');
      toggle.type = 'button';
      toggle.className = 'pm-diagram-toggle';
      toggle.dataset['event'] = 'editor.base-block.toggle';
      toggle.addEventListener('mousedown', (event) => event.preventDefault());
      toggle.addEventListener('click', () => {
        const editing = this.dom.dataset['mode'] === 'edit';
        this.setBaseMode(editing ? 'preview' : 'edit');
        if (!editing) this.focusCode();
      });
      this.base = { panel, toggle };
      actions.prepend(toggle);
      this.dom.append(panel.element);
      this.dom.addEventListener(REVEAL_EVENT, () => this.setBaseMode('edit'));
      this.setBaseMode(node.textContent.trim() ? 'preview' : 'edit');
    }
    this.render();
  }

  /** Shows the picture of a plugin that draws this block's language, or none. */
  private syncPicture() {
    const drawn = codeBlockFor(this.renderers, this.node.attrs['language']);
    if ((drawn?.language ?? null) === (this.diagram?.language ?? null)) return;
    if (this.diagram) {
      this.diagram.destroy();
      this.diagram.toggle.remove();
      this.diagram.element.remove();
      this.diagram = null;
      delete this.dom.dataset['mode'];
      delete this.dom.dataset['diagram'];
    }
    if (drawn && this.renderers) {
      this.diagram = new CodePreview(
        this.dom,
        drawn,
        this.renderers,
        this.node.textContent,
        () => this.focusCode(),
        this.caretInside(),
      );
      this.actions.prepend(this.diagram.toggle);
      this.dom.append(this.diagram.element);
    }
  }

  /** Whether the caret is in this block: a picture that arrives then leaves its source showing. */
  private caretInside(): boolean {
    // By the node itself, not getPos: a view built mid-update has no position yet.
    const { $from, $to } = this.view.state.selection;
    return $from.parent === this.node && $to.parent === this.node;
  }

  /** A plugin was turned on or off: the language list and the picture follow. */
  private followPlugins() {
    this.select.replaceChildren();
    languageOptions(this.select, this.renderers);
    this.render();
    this.syncPicture();
  }

  private setBaseMode(mode: 'preview' | 'edit') {
    if (!this.base) return;
    this.dom.dataset['mode'] = mode;
    this.base.toggle.textContent = mode === 'edit' ? 'Preview' : 'Edit';
    this.base.toggle.setAttribute('aria-label', mode === 'edit' ? 'Preview Base' : 'Edit Base');
  }

  /** Puts the caret at the end of the code (after switching a diagram to its source). */
  private focusCode() {
    const pos = this.getPos();
    if (pos === undefined) return;
    const end = pos + this.node.nodeSize - 1;
    this.view.dispatch(
      this.view.state.tr.setSelection(TextSelection.create(this.view.state.doc, end)),
    );
    this.view.focus();
  }

  private render() {
    const language = this.node.attrs['language'] as string | null;
    const value = pickerValue(language, this.renderers);
    if (value && ![...this.select.options].some((option) => option.value === value)) {
      // A fence name the picker does not list stays selectable (and plain).
      const option = document.createElement('option');
      option.value = value;
      option.textContent = value;
      option.dataset['custom'] = 'true';
      this.select.append(option);
    }
    this.select.value = value;
    const resolved = resolveLanguage(language);
    this.dom.dataset['language'] = language ?? '';
    this.contentDOM.className = resolved ? `hljs language-${resolved.id}` : 'hljs';
  }

  private setLanguage(language: string | null) {
    const pos = this.getPos();
    if (pos === undefined) return;
    const { tr } = this.view.state;
    this.view.dispatch(tr.setNodeAttribute(pos, 'language', language));
    this.view.focus();
  }

  update(node: PMNode): boolean {
    if (node.type !== this.node.type) return false;
    const drawn = codeBlockFor(this.renderers, node.attrs['language']);
    if ((drawn?.language ?? null) !== (this.diagram?.language ?? null)) return false;
    if (isBaseBlock(node.attrs['language']) !== (this.base !== null) && this.bases) return false;
    this.node = node;
    this.render();
    this.diagram?.setSource(node.textContent);
    this.base?.panel.setAsk({ yaml: node.textContent, view: null });
    return true;
  }

  stopEvent(event: Event): boolean {
    // The toolbar's controls handle their own events.
    return (
      event.target instanceof Node &&
      !this.contentDOM.contains(event.target) &&
      this.dom.contains(event.target)
    );
  }

  ignoreMutation(mutation: ViewMutationRecord): boolean {
    if (mutation.type === 'selection') return false;
    return !this.contentDOM.contains(mutation.target);
  }

  destroy(): void {
    this.diagram?.destroy();
    this.offPlugins?.();
    this.base?.panel.destroy();
  }
}

/**
 * Highlighting as its own extension: TipTap's `extend()` copies a function
 * like `addProseMirrorPlugins` into every extension built on this one (as
 * `alignNode` does), so a plugin added there next to `this.parent()` would be
 * added twice.
 */
export const CodeHighlight = Extension.create({
  name: 'codeHighlight',
  addProseMirrorPlugins: () => [codeHighlightPlugin()],
});

/** TipTap's code block with Penmoss's fences, indenting and view. */
export const PenmossCodeBlock = CodeBlock.extend<
  CodeBlockOptions & {
    bases: BaseEmbedServices | undefined;
    plugins: PluginEditorServices | undefined;
    nativeClipboard: NativeClipboardWriter | undefined;
  }
>({
  addKeyboardShortcuts() {
    // TipTap's Mod-Alt-c is AltGr+C off Apple platforms: the toggle takes the platform's key.
    const { 'Mod-Alt-c': toggle, ...inherited } = this.parent?.() ?? {};
    return {
      ...inherited,
      ...(toggle
        ? {
            // On a list item's line, the code block goes in the item (PEN-336).
            [codeBlockKey()]: (props) =>
              inListItemLine(this.editor.state)
                ? this.editor
                    .chain()
                    .command(({ tr }) => codeBlockInListItem(tr, this.type, { language: null }))
                    .run()
                : toggle(props),
          }
        : {}),
      Enter: (props) =>
        nextItemAfterCode(this.editor.state, this.editor.view.dispatch) ||
        (inherited['Enter']?.(props) ?? false),
      Tab: () => indentCode('in')(this.editor.state, this.editor.view.dispatch),
      'Shift-Tab': () => indentCode('out')(this.editor.state, this.editor.view.dispatch),
    };
  },

  addInputRules() {
    const language = (match: RegExpMatchArray) => ({ language: match[1] || null });
    return [
      textblockTypeInputRule({ find: BACKTICK_FENCE, type: this.type, getAttributes: language }),
      textblockTypeInputRule({ find: TILDE_FENCE, type: this.type, getAttributes: language }),
      // A list item's line can't be a code block: there, one goes in the item (PEN-336).
      listItemFence(BACKTICK_FENCE, this.type),
      listItemFence(TILDE_FENCE, this.type),
    ];
  },

  addOptions() {
    return { ...this.parent!(), bases: undefined, plugins: undefined, nativeClipboard: undefined };
  },

  addNodeView() {
    const bases = this.options.bases;
    const renderers = codeBlockRenderers(this.options.plugins);
    const nativeClipboard = this.options.nativeClipboard;
    return ({ node, view, getPos }) =>
      new CodeBlockView(node, view, getPos, bases, renderers, nativeClipboard);
  },
});
