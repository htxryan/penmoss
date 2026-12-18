/**
 * The page's third-party notices (A1568): what the app ships under another licence, each
 * licence as its package has it now, so an update that changes one fails here until the notice
 * follows. The Characters' notice is the one Android ships beside their file.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { describe, expect, it } from 'vitest';

const at = (path: string) => new URL(path, import.meta.url);
const notices = readFileSync(at('../../public/third-party-notices.txt'), 'utf8');
/** A package's licence file, from the web app's own node_modules. */
const licence = (name: string) =>
  readFileSync(at(`../../node_modules/${name}/LICENSE`), 'utf8').trim();

describe('third-party-notices.txt', () => {
  it('holds Lucide’s licence, with the Feather icons’ MIT notice, as its packages have it', () => {
    expect(notices).toContain(licence('lucide-static'));
    expect(licence('@lucide/icons')).toBe(licence('lucide-static'));
    expect(notices).toContain('derived from the Feather project');
  });

  it('holds the Characters’ notice word for word: emojibase-data’s licence and Unicode’s', () => {
    const data = readFileSync(at('../../../../packages/core/data/NOTICE.txt'), 'utf8');
    expect(notices).toContain(data.trim());
    const emojibase = createRequire(at('../../../../package.json'));
    expect(data).toContain(
      readFileSync(emojibase.resolve('emojibase-data/LICENSE'), 'utf8').trim(),
    );
    expect(data).toContain('UNICODE LICENSE V3');
  });

  it('holds Excalidraw’s MIT licence, at the version its plugin ships (PEN-296 T11)', () => {
    const plugin = JSON.parse(
      readFileSync(at('../../../../plugins/excalidraw/package.json'), 'utf8'),
    ) as { dependencies: Record<string, string> };
    const version = plugin.dependencies['@excalidraw/excalidraw'];
    expect(notices).toContain(`Excalidraw ${version} (https://excalidraw.com)`);
    expect(notices).toContain('MIT License\n\nCopyright (c) 2020 Excalidraw');
  });

  it('holds MapLibre GL JS’s licence, at the version the Maps plugin ships (PEN-376)', () => {
    const plugin = JSON.parse(
      readFileSync(at('../../../../plugins/maps/package.json'), 'utf8'),
    ) as { dependencies: Record<string, string> };
    const version = plugin.dependencies['maplibre-gl'];
    expect(notices).toContain(`MapLibre GL JS ${version} (https://maplibre.org)`);
    const licence = readFileSync(
      at('../../../../plugins/maps/node_modules/maplibre-gl/LICENSE.txt'),
      'utf8',
    ).trim();
    expect(notices).toContain(licence);
  });

  it('holds every Excalidraw font family’s notice, and the OFL and MIT licences they are under (A1878)', () => {
    const fonts = at(
      '../../../../plugins/excalidraw/node_modules/@excalidraw/excalidraw/dist/prod/fonts/',
    );
    const names: Record<string, string> = {
      Assistant: 'Assistant: Copyright',
      Cascadia: 'Cascadia Code: Copyright',
      ComicShanns: 'Comic Shanns\n\nMIT License\n\nCopyright (c) 2018 Shannon Miwa',
      Excalifont: 'Excalifont: Copyright',
      Liberation: 'Liberation Sans 2.1.5: Digitized data copyright',
      Lilita: 'Lilita One: Copyright',
      Nunito: 'Nunito: Copyright',
      Virgil: 'Virgil: Copyright',
      Xiaolai: 'Xiaolai SC: Copyright',
    };
    const families = readdirSync(fonts, { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name);
    expect(families.sort()).toEqual(Object.keys(names).sort());
    for (const family of families) expect(notices).toContain(names[family]);
    expect(notices).toContain('SIL OPEN FONT LICENSE Version 1.1 - 26 February 2007');
    expect(notices).toContain('Original or Modified Versions, may be sold by itself.');
  });

  it('names the versions the app depends on', () => {
    const web = JSON.parse(readFileSync(at('../../package.json'), 'utf8')) as {
      dependencies: Record<string, string>;
    };
    expect(notices).toContain(`Lucide ${web.dependencies['lucide-static']} `);
    expect(web.dependencies['@lucide/icons']).toBe(web.dependencies['lucide-static']);
  });
});
