/**
 * The right-click menu for text in the Mac app (A2050): spelling suggestions, Cut, Copy, Paste
 * and Look Up. Main builds it and knows whether the word clicked is misspelled; a right-click in
 * a note with nothing selected still opens Insert Block when it is not (A1388).
 */
import { desktop, type PenmossDesktop } from '@penmoss/host-api';

/** Insert Block, waiting to hear that the word under the click is spelled right. */
let waiting: (() => boolean) | null = null;

/** What a note's right-click does with Insert Block: at once, or once main has answered. */
export function blockContextMenu(): true | ((open: () => boolean) => void) {
  if (!desktop()?.contextMenu) return true;
  return (open) => {
    waiting = open;
  };
}

/** Answers main's right-clicks: Insert Block where a note asked for it, else the text's menu. */
export function startContextMenu(
  bridge: PenmossDesktop | null = desktop(),
  win: Window = window,
): () => void {
  const menu = bridge?.contextMenu;
  if (!menu) return () => undefined;
  // Each right-click starts afresh, ahead of the note's own handler.
  const forget = () => {
    waiting = null;
  };
  win.addEventListener('contextmenu', forget, true);
  const stop = menu.onAsked(({ misspelled }) => {
    const open = waiting;
    waiting = null;
    if (!misspelled && open?.()) return;
    menu.show();
  });
  return () => {
    stop();
    win.removeEventListener('contextmenu', forget, true);
  };
}
