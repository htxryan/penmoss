/**
 * The selection toolbar extension (T14): wraps `SelectionToolbar` in TipTap's BubbleMenu plugin,
 * binds `Alt-F10` and `Mod-k`, and hides the toolbar when a comment opens or focus leaves.
 */
import { Extension, type Editor } from '@tiptap/core';
import { BubbleMenuPlugin } from '@tiptap/extension-bubble-menu';
import { NodeSelection, PluginKey } from '@tiptap/pm/state';
import { COMMENT_ADD_EVENT } from './comments';
import { SelectionToolbar } from './selection-toolbar';

export { LINK_REFUSED, normaliseHref } from './selection-toolbar';

export const selectionToolbarKey = new PluginKey('penmossSelectionToolbar');

/** Whether the toolbar belongs over this selection: text, outside code, in an editable note. */
export function wantsToolbar(editor: Editor): boolean {
  const { state } = editor;
  const { selection } = state;
  if (!editor.isEditable || selection.empty || selection instanceof NodeSelection) return false;
  if (selection.$from.parent.type.spec.code || selection.$to.parent.type.spec.code) return false;
  return state.doc.textBetween(selection.from, selection.to, ' ').trim().length > 0;
}

/** The document the editor is mounted in (an Electron or test window may not be the global one). */
function ownerDocumentOf(editor: Editor): Document {
  const element = editor.options.element as { ownerDocument?: Document } | null | undefined;
  return element?.ownerDocument ?? document;
}

export interface SelectionToolbarStorage {
  toolbar: SelectionToolbar | null;
}

export const SelectionToolbarExtension = Extension.create<object, SelectionToolbarStorage>({
  name: 'selectionToolbar',

  addStorage() {
    return { toolbar: null };
  },

  addProseMirrorPlugins() {
    const { editor, storage } = this;
    const toolbar = new SelectionToolbar(editor, ownerDocumentOf(editor));
    storage.toolbar = toolbar;
    return [
      BubbleMenuPlugin({
        pluginKey: selectionToolbarKey,
        editor,
        element: toolbar.element,
        updateDelay: 120,
        // Tiptap's destroy leaves its 120 ms update timer running: a selection made just before
        // the editor closes lands here on a destroyed view, maybe after its document has gone.
        // A view taken off the page without being destroyed is asked nothing either: its
        // document may be gone too (a test file's teardown, three times on CI, #386).
        shouldShow: ({ view }) =>
          !view.isDestroyed &&
          view.dom.isConnected &&
          (view.hasFocus() || toolbar.hasFocus) &&
          wantsToolbar(editor),
        options: {
          placement: 'top',
          offset: 8,
          flip: {},
          shift: { padding: 8 },
          onShow: () => {
            // BubbleMenu makes the toolbar itself a tab stop; its controls are (roving tabindex).
            toolbar.element.tabIndex = -1;
            toolbar.refresh();
          },
          onUpdate: () => toolbar.refresh(),
          onHide: () => toolbar.reset(),
        },
      }),
    ];
  },

  addKeyboardShortcuts() {
    const show = () => {
      if (!wantsToolbar(this.editor)) return false;
      this.editor.view.dispatch(this.editor.state.tr.setMeta(selectionToolbarKey, 'show'));
      return true;
    };
    return {
      'Alt-F10': () => {
        if (!show()) return false;
        this.storage.toolbar?.focus();
        return true;
      },
      'Mod-k': () => {
        if (!show()) return false;
        this.storage.toolbar?.openLink();
        return true;
      },
    };
  },

  onCreate() {
    const hide = () =>
      this.editor.view.dispatch(this.editor.state.tr.setMeta(selectionToolbarKey, 'hide'));
    // A comment on the selection (T52 item 5): its composer floats at the passage and takes
    // focus, so the toolbar goes rather than show through beside it. Clicking Comment keeps the
    // toolbar's BubbleMenu from hiding on the editor's blur, so it is hidden here.
    this.editor.view.dom.addEventListener(COMMENT_ADD_EVENT, hide);
    // Leaving the toolbar for somewhere other than the note hides it.
    const toolbar = this.storage.toolbar;
    toolbar?.element.addEventListener('focusout', (event) => {
      // Going already, with the focus in it: hiding it again now takes it off the page twice.
      if (toolbar.element.style.visibility === 'hidden') return;
      const next = event.relatedTarget as Node | null;
      if (next && (toolbar.element.contains(next) || this.editor.view.dom.contains(next))) return;
      if (!this.editor.view.hasFocus()) hide();
    });
  },
});
