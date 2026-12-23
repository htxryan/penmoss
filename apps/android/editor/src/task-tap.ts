/**
 * A tap on a checklist's box with the note not being typed in (PEN-431) ticks it and no more:
 * TipTap's own handler puts the cursor in the note first, which on a phone brings the keyboard
 * up over the list. With the cursor already in the note, TipTap's handler runs as it does.
 */
import type { Editor } from '@tiptap/core';

const BOX = "ul[data-type='taskList'] li > label > input[type='checkbox']";

export function installTaskTaps(root: HTMLElement, current: () => Editor | null | undefined): void {
  let writing = false;
  // Before the tap moves the focus: a tap beside the box, on its label, takes it from the text.
  root.addEventListener('pointerdown', () => (writing = current()?.view.hasFocus() ?? false), true);
  root.addEventListener(
    'change',
    (event) => {
      const editor = current();
      const box = event.target;
      if (writing || !editor?.isEditable || !(box instanceof HTMLInputElement)) return;
      const content = box.matches(BOX) ? box.closest('li')?.querySelector(':scope > div') : null;
      if (!content || !editor.view.dom.contains(box)) return;
      const at = editor.view.posAtDOM(content, 0) - 1;
      const item = at < 0 ? null : editor.state.doc.nodeAt(at);
      if (item?.type.name !== 'taskItem') return;
      event.stopPropagation();
      editor.view.dispatch(
        editor.state.tr.setNodeMarkup(at, undefined, { ...item.attrs, checked: box.checked }),
      );
      // The tap's label gave the box the focus; nothing on the page keeps it.
      box.blur();
    },
    true,
  );
}
