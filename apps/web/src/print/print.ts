/**
 * Printing the page (A2054): File → Print… in the Mac app and in a browser. The theme's light
 * colours show while it prints, since paper is white, and pictures drawn as they are scrolled to
 * are drawn (the editor hears `beforeprint` too); print.css does the rest.
 */
import { bestEffort } from '@penmoss/core/best-effort';
import type { PenmossDesktop } from '@penmoss/host-api';

/** What is still being drawn: a diagram, an attached picture on its way. */
const DRAWING = '[data-diagram="pending"], [data-diagram="loading"], [data-state="loading"]';
/** A picture takes the light colours once they have settled for this long (code-preview.ts). */
const SETTLE_MS = 400;
/** No longer than this: a picture that never comes is printed as it is. */
const MOST_MS = 5000;

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function drawn(doc: Document): Promise<void> {
  const end = Date.now() + MOST_MS;
  do await wait(SETTLE_MS);
  while (doc.querySelector(DRAWING) && Date.now() < end);
}

export function startPrinting(
  win: Window,
  theme: { print(on: boolean): void },
  bridge: PenmossDesktop | null,
): () => void {
  const before = () => theme.print(true);
  const after = () => theme.print(false);
  win.addEventListener('beforeprint', before);
  win.addEventListener('afterprint', after);
  // A browser prints at once. The Mac app waits until the page is ready.
  let printing = false;
  const stop = bridge?.print?.onAsked(() => {
    if (printing) return;
    printing = true;
    win.dispatchEvent(new Event('beforeprint'));
    void bestEffort(drawn(win.document).then(() => bridge.print!.show())).then(() => {
      printing = false;
      win.dispatchEvent(new Event('afterprint'));
    });
  });
  return () => {
    stop?.();
    win.removeEventListener('beforeprint', before);
    win.removeEventListener('afterprint', after);
  };
}
