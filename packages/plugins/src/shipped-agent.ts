/**
 * The files Penmoss's own plug-ins give agents (PEN-296 T5), by plug-in id, at the paths their
 * manifests name: they ship with the app, not in a notebook, so every host bundles them here.
 */
import { EXCALIDRAW_GUIDE } from '@penmoss/plugin-excalidraw/agent';
import { CHECK_PAGE, PAGE_GUIDE } from '@penmoss/plugin-pages/agent';
import { EXCALIDRAW_ID, PAGES_ID } from './shipped';

export const SHIPPED_AGENT_FILES: Readonly<Record<string, ReadonlyMap<string, string>>> = {
  [PAGES_ID]: new Map([
    ['guide.md', PAGE_GUIDE],
    ['tools/check.js', CHECK_PAGE],
  ]),
  [EXCALIDRAW_ID]: new Map([['guide.md', EXCALIDRAW_GUIDE]]),
};
