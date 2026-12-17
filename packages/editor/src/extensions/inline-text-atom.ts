/**
 * An inline atom whose text is edited in place in a small field (PEN-362, PEN-366): a hidden
 * comment's text, an inline footnote's markdown. As inline maths does it (math.ts): a click or
 * Enter on the selected atom opens the field; Enter or a click elsewhere saves, Escape cancels
 * (a new, empty one keeps what was typed). The field edits a copy: when a peer changed the text
 * meanwhile, theirs stands and ours goes in beside it, so nothing typed is lost. One that a peer
 * deleted mid-edit comes back with what was typed. An atom left empty is removed.
 */
import type { Editor } from '@tiptap/core';
import type { Node as PMNode } from '@tiptap/pm/model';
import { NodeSelection, TextSelection } from '@tiptap/pm/state';
import type { Decoration, EditorView, NodeView } from '@tiptap/pm/view';

/** The DOM event that opens an atom's field (Enter on it, or a command that made it). */
export const INLINE_EDIT_EVENT = 'pm-inline-text-edit';

export interface InlineTextOptions {
  /** The attribute holding the text. */
  readonly attr: string;
  /** The view's class, e.g. `pm-hidden-comment`. */
  readonly className: string;
  /** The field's accessible name, e.g. “Hidden Comment”. */
  readonly label: string;
  /** Analytics event for a click that opens the field. */
  readonly event: string;
  /** Text as it may be stored (the field's value goes through it on save). */
  readonly clean?: (value: string) => string;
  /** Draws the atom's face into `dom` from its text and its decorations. */
  readonly draw: (dom: HTMLElement, text: string, decorations: readonly Decoration[]) => void;
}

export class InlineTextView implements NodeView {
  readonly dom: HTMLElement;
  private readonly face: HTMLElement;
  private field: HTMLInputElement | null = null;
  private opened = '';
  private destroyed = false;
  private readonly onEditorDestroy = () => this.close(true, false);

  constructor(
    private node: PMNode,
    private readonly view: EditorView,
    private readonly getPos: () => number | undefined,
    private readonly options: InlineTextOptions,
    private decorations: readonly Decoration[],
    private readonly editor?: Editor,
  ) {
    this.dom = document.createElement('span');
    this.dom.className = options.className;
    this.face = document.createElement('span');
    this.face.className = `${options.className}-face`;
    this.face.dataset['event'] = options.event;
    this.dom.append(this.face);
    this.dom.addEventListener('click', (event) => {
      if (this.field || !(event.target instanceof Node) || !this.face.contains(event.target))
        return;
      if (event.defaultPrevented) return;
      event.preventDefault();
      this.edit();
    });
    this.dom.addEventListener(INLINE_EDIT_EVENT, () => this.edit());
    editor?.on('destroy', this.onEditorDestroy);
    this.draw();
  }

  private get text(): string {
    return (this.node.attrs[this.options.attr] as string | undefined) ?? '';
  }

  private draw(): void {
    this.options.draw(this.face, this.text, this.decorations);
  }

  /** Opens the field. */
  edit(): void {
    if (this.field || !this.view.editable) return;
    this.opened = this.text;
    const field = document.createElement('input');
    field.className = `${this.options.className}-field pm-inline-text-field`;
    field.value = this.text;
    field.setAttribute('aria-label', this.options.label);
    field.size = Math.max(8, Math.min(60, this.text.length + 2));
    field.addEventListener('input', () => {
      field.size = Math.max(8, Math.min(60, field.value.length + 2));
    });
    field.addEventListener('keydown', (event) => {
      if (event.isComposing) return;
      if (event.key === 'Enter' || event.key === 'Escape') {
        event.preventDefault();
        this.close(event.key !== 'Escape' || this.opened === '', true);
      }
    });
    field.addEventListener('blur', () => this.close(true, false));
    this.field = field;
    this.dom.classList.add('is-editing');
    this.face.hidden = true;
    this.dom.append(field);
    field.focus();
  }

  private close(save: boolean, returnCaret: boolean): void {
    const field = this.field;
    if (!field) return;
    this.field = null;
    field.remove();
    this.dom.classList.remove('is-editing');
    this.face.hidden = false;
    const pos = this.getPos();
    if (pos === undefined || this.destroyed) return;
    const clean = this.options.clean ?? ((value: string) => value);
    const value = clean(save ? field.value : this.opened);
    const tr = this.view.state.tr;
    let end = pos + this.node.nodeSize;
    if (!value.trim() && this.text === this.opened) {
      // Nothing written: the atom goes, as an empty formula would leave nothing behind.
      tr.delete(pos, end);
      end = pos;
    } else if (value !== this.opened) {
      if (this.text === this.opened) {
        tr.setNodeAttribute(pos, this.options.attr, value);
      } else {
        // A peer changed it meanwhile: theirs stands, ours goes in after it.
        tr.insert(end, this.node.type.create({ ...this.node.attrs, [this.options.attr]: value }));
      }
    }
    if (returnCaret)
      tr.setSelection(TextSelection.near(tr.doc.resolve(Math.min(end, tr.doc.content.size))));
    if (tr.docChanged || returnCaret) this.view.dispatch(tr);
    if (returnCaret) this.view.focus();
  }

  update(node: PMNode, decorations: readonly Decoration[]): boolean {
    if (node.type !== this.node.type) return false;
    this.node = node;
    this.decorations = decorations;
    this.draw();
    return true;
  }

  selectNode(): void {
    this.dom.classList.add('ProseMirror-selectednode');
  }

  deselectNode(): void {
    this.dom.classList.remove('ProseMirror-selectednode');
  }

  stopEvent(event: Event): boolean {
    return event.target instanceof Node && Boolean(this.field?.contains(event.target));
  }

  ignoreMutation(): boolean {
    return true;
  }

  destroy(): void {
    this.destroyed = true;
    this.editor?.off('destroy', this.onEditorDestroy);
    const field = this.field;
    this.field = null;
    if (!field || field.value === this.opened) return;
    // Deleted or rebuilt by a peer mid-edit: what was typed goes back where the caret is.
    const { view } = this;
    const node = this.node.type.create({ ...this.node.attrs, [this.options.attr]: field.value });
    queueMicrotask(() => {
      if (view.isDestroyed || !view.editable) return;
      view.dispatch(view.state.tr.replaceSelectionWith(node, false));
    });
  }
}

/** Enter on a selected atom of one of `types` opens its field. */
export function editSelectedInlineText(view: EditorView, types: readonly string[]): boolean {
  const { selection } = view.state;
  if (!(selection instanceof NodeSelection) || !types.includes(selection.node.type.name)) {
    return false;
  }
  view.nodeDOM(selection.from)?.dispatchEvent(new CustomEvent(INLINE_EDIT_EVENT));
  return true;
}

/** Opens the field of the atom at `pos` (one a command just made). */
export function editInlineTextAt(view: EditorView, pos: number): void {
  view.nodeDOM(pos)?.dispatchEvent(new CustomEvent(INLINE_EDIT_EVENT));
}
