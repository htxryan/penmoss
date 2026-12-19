/**
 * Templates and Note Composer in the editor (PEN-363, PEN-373): where the app opens its template
 * picker, for the slash menu's Template… item, and whether the selection toolbar offers Extract
 * to New Note (which asks the app with `EXTRACT_EVENT`). Without them, neither is offered.
 */
import { Extension, type Editor } from '@tiptap/core';

export interface TemplatesOptions {
  readonly pick: (() => void) | undefined;
  readonly extract: boolean;
}

/** The selection toolbar's Extract to New Note: the app opens its dialog on the note's editor. */
export const EXTRACT_EVENT = 'penmoss:extract';

export function requestExtract(editor: Editor): void {
  editor.view.dom.dispatchEvent(new CustomEvent(EXTRACT_EVENT, { bubbles: true }));
}

/** Whether the app takes Extract to New Note from the selection toolbar. */
export function extractEnabled(editor: Editor): boolean {
  const extension = editor.extensionManager.extensions.find((each) => each.name === 'templates');
  return (extension?.options as TemplatesOptions | undefined)?.extract === true;
}

export const Templates = Extension.create<TemplatesOptions>({
  name: 'templates',
  addOptions() {
    return { pick: undefined, extract: false };
  },
});

/** The app's template picker, when it gave the editor one. */
export function templatePickerOf(editor: Editor): (() => void) | undefined {
  const extension = editor.extensionManager.extensions.find((each) => each.name === 'templates');
  return (extension?.options as TemplatesOptions | undefined)?.pick;
}
