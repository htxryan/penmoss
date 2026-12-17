/**
 * Templates in the editor (PEN-363): where the app opens its template picker, for the slash
 * menu's Template… item. Without `pick` (a host with no templates), the item isn't offered.
 */
import { Extension, type Editor } from '@tiptap/core';

export interface TemplatesOptions {
  readonly pick: (() => void) | undefined;
}

export const Templates = Extension.create<TemplatesOptions>({
  name: 'templates',
  addOptions() {
    return { pick: undefined };
  },
});

/** The app's template picker, when it gave the editor one. */
export function templatePickerOf(editor: Editor): (() => void) | undefined {
  const extension = editor.extensionManager.extensions.find((each) => each.name === 'templates');
  return (extension?.options as TemplatesOptions | undefined)?.pick;
}
