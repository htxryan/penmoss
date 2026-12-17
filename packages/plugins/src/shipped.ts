/**
 * The plugins shipped with the app (P11): their manifests, checked at build time by the tests.
 * Their files are served from the app's own (the Mac's resources, the APK's assets, the relay's
 * static files).
 */
import pages from '@penmoss/plugin-pages/manifest' with { type: 'json' };
import excalidraw from '@penmoss/plugin-excalidraw/manifest' with { type: 'json' };
import dates from '@penmoss/plugin-dates/manifest' with { type: 'json' };
import icons from '@penmoss/plugin-icons/manifest' with { type: 'json' };
import tables from '@penmoss/plugin-tables/manifest' with { type: 'json' };
import outliner from '@penmoss/plugin-outliner/manifest' with { type: 'json' };
import maps from '@penmoss/plugin-maps/manifest' with { type: 'json' };
import templater from '@penmoss/plugin-templater/manifest' with { type: 'json' };
import { PAGE_TEMPLATES } from '@penmoss/plugin-pages/templates';
import { parseManifest, describeProblems, type Manifest } from './manifest';

function shipped(json: unknown): Manifest {
  const result = parseManifest(json);
  if (!result.ok)
    throw new Error(`A shipped plugin's manifest is wrong:\n${describeProblems(result.problems)}`);
  return result.manifest;
}

/** Every shipped plugin, in the order Settings lists them. */
export const SHIPPED: readonly Manifest[] = [
  shipped(pages),
  shipped(excalidraw),
  shipped(maps),
  // Features Obsidian gets from community plugins (PEN-367, PEN-371, PEN-364, PEN-361).
  shipped(dates),
  shipped(icons),
  shipped(tables),
  shipped(outliner),
  // Templater's extras for templates (PEN-363).
  shipped(templater),
];

/** Pages' id (PEN-297). */
export const PAGES_ID = 'app.penmoss.pages';

/** Excalidraw's id (PEN-296 T11): drawings, a block type. */
export const EXCALIDRAW_ID = 'app.penmoss.excalidraw';

/** Maps' id (PEN-376): the Map layout for bases. */
export const MAPS_ID = 'app.penmoss.maps';

/** Each shipped plugin's folder in the app's `plugins/` (and in the repository's). */
export const SHIPPED_FOLDERS: Readonly<Record<string, string>> = {
  [PAGES_ID]: 'pages',
  [EXCALIDRAW_ID]: 'excalidraw',
  'app.penmoss.dates': 'dates',
  'app.penmoss.icons': 'icons',
  'app.penmoss.tables': 'tables',
  'app.penmoss.outliner': 'outliner',
  [MAPS_ID]: 'maps',
  'app.penmoss.templater': 'templater',
};

/** A start for a new item of a shipped kind: its name and first files. */
export interface ShippedTemplate {
  readonly id: string;
  readonly name: string;
  readonly description: string;
  readonly files: Readonly<Record<string, string>>;
}

export { templateFiles } from '@penmoss/plugin-pages/templates';

/** What a new item of each shipped kind begins with, by kind (`app.penmoss.pages/page`). */
export const SHIPPED_TEMPLATES: Readonly<Record<string, readonly ShippedTemplate[]>> = {
  [`${PAGES_ID}/page`]: PAGE_TEMPLATES,
};
