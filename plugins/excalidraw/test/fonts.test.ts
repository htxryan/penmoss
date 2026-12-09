// @vitest-environment node
/**
 * The plug-in's fonts (A1878): Penmoss's own Liberation Sans 2.1.5, under the OFL, takes the place
 * of the GPL 1.05 copy in Excalidraw's package, at the same path, so Excalidraw finds it.
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { excalidrawFontFiles, excalidrawFontSource } from '../excalidraw-assets';

const own = fileURLToPath(new URL('../fonts', import.meta.url));
const ownFiles = readdirSync(own, { recursive: true, withFileTypes: true })
  .filter((entry) => entry.isFile())
  .map((entry) => `${entry.parentPath.slice(own.length + 1)}/${entry.name}`);

describe('the Excalidraw fonts the plug-in ships', () => {
  it('puts each of its own fonts at a path Excalidraw has, so none is left unused', () => {
    expect(ownFiles).toEqual(['Liberation/LiberationSans-Regular.woff2']);
    const files = excalidrawFontFiles();
    for (const file of ownFiles) expect(files).toContain(file);
  });

  it('serves its own Liberation Sans, and Excalidraw’s file for the rest', () => {
    expect(excalidrawFontSource('Liberation/LiberationSans-Regular.woff2')).toBe(
      `${own}/Liberation/LiberationSans-Regular.woff2`,
    );
    const virgil = excalidrawFontSource('Virgil/Virgil-Regular.woff2');
    expect(virgil).toContain('node_modules/@excalidraw/excalidraw/dist/prod/fonts/');
    expect(existsSync(virgil)).toBe(true);
  });

  it('is the 2.1.5 release, under the OFL, and a WOFF2', () => {
    const font = readFileSync(`${own}/Liberation/LiberationSans-Regular.woff2`);
    expect(font.subarray(0, 4).toString('latin1')).toBe('wOF2');
    expect(font.length).toBe(146980);
  });
});
