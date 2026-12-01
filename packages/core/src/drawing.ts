/**
 * A drawing's words (PEN-28; PEN-189), one source for the editor, the Mac's and Android's drawing
 * editors and the sample notes: the alt text a new drawing gets, the editor's title, and what it
 * says when a drawing can't be opened or saved. Only "this Mac" and "this phone" differ.
 */

/**
 * The alt text a new drawing gets, the slash menu's name for it: the markdown's
 * `![Excalidraw Diagram](…)`. Older drawings keep the `![Drawing](…)` they were made with.
 */
export const DRAWING_ALT = 'Excalidraw Diagram';

/** The editor's title: a new drawing's, or one opened again. */
export function drawingTitle(isNew: boolean): string {
  return `${isNew ? 'New' : 'Edit'} ${DRAWING_ALT}`;
}

/** A drawing whose scene file this device doesn't have yet. */
export function drawingMissing(device: 'Mac' | 'phone'): string {
  return `This drawing's file isn't on this ${device} yet`;
}

export const DRAWING_EDITOR_UNLOADED = "The drawing editor couldn't be loaded";

export const DRAWING_UNREADABLE = "This drawing's file couldn't be read";

/** A drawing that couldn't be saved, and why. */
export function drawingNotSaved(error: unknown): string {
  return `The drawing couldn't be saved: ${error instanceof Error ? error.message : String(error)}`;
}
