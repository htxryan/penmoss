/**
 * Save To… and Export Image… (A1447) from inside the frame (PEN-296 T11). Excalidraw saves a file
 * by clicking a download link it made, which a sandboxed frame may not follow; each such click
 * goes to the app instead (`ui.saveFile`), which asks where to save it, as it always has.
 */
import type { PenmossFrame } from '@penmoss/core/plugin-api';

export function saveDownloads(penmoss: PenmossFrame): void {
  const click = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'click')?.value as (
    this: HTMLElement,
  ) => void;
  HTMLAnchorElement.prototype.click = function (this: HTMLAnchorElement) {
    const href = this.href;
    if (!this.download || !(href.startsWith('blob:') || href.startsWith('data:'))) {
      click.call(this);
      return;
    }
    const name = this.download;
    void (async () => {
      const blob = await (await fetch(href)).blob();
      await penmoss.call('ui.saveFile', {
        name,
        type: blob.type,
        bytes: new Uint8Array(await blob.arrayBuffer()),
      });
    })();
  };
}
