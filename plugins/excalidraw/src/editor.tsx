/**
 * The Excalidraw plug-in's block editor (PEN-296 T11): what the drawing editor was in the apps
 * (PEN-28, PEN-189), now in the plug-in's frame. The app opens it on a drawing's scene, or on
 * nothing for a new one (`block.open`); its Done asks for the drawing (`block.finish`), which goes
 * back as the scene and its SVG (`block.done`), or nothing for a new drawing left empty
 * (`block.cancel`). Save To… and Export Image… go to the app (`ui.saveFile`), which asks where.
 *
 * Excalidraw is set up before it loads (its fonts in this plug-in's folder, never a CDN), so it
 * loads in a chunk of its own after.
 */
import { prepareExcalidraw } from './font-faces';
import type { Penmoss } from './penmoss';

const penmoss = (window as unknown as { penmoss: Penmoss }).penmoss;
prepareExcalidraw(new URL('./', document.baseURI).href);
void import('./app').then(({ run }) => run(penmoss));
