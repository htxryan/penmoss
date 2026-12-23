import type { CollabEditor } from '@penmoss/editor';
import type { MouseEvent } from 'react';

/**
 * A click in the empty space under a note's text puts the caret at its end, ready to write on:
 * a short note is mostly that space. A drag that selected something is left alone.
 */
export function writeFromBelow(
  event: MouseEvent<HTMLElement>,
  editor: CollabEditor['editor'] | null,
): void {
  const target = event.target as Element;
  if (!editor?.isEditable || !target.matches('.note-scroll, .doc')) return;
  const { dom } = editor.view;
  if (!dom.isConnected || dom.offsetParent === null) return;
  if (event.clientY < dom.getBoundingClientRect().bottom) return;
  if (dom.ownerDocument.getSelection()?.isCollapsed === false) return;
  editor.commands.focus('end', { scrollIntoView: false });
  // At once: the command focuses a frame later, and the first keys typed would be lost.
  editor.view.focus();
}
