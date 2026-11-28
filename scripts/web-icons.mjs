// The web app's home screen icons (PEN-204, A402, docs/brand.md): PNGs of the Moss Pen for its
// manifest and for iOS, made with macOS's `sips` from the masters scripts/brand-assets.mjs writes.
// `task brand` runs it on a Mac, after brand-assets.mjs:
//
// - icons/icon-192.png, icons/icon-512.png: the rounded tile, the manifest's `any` icons;
// - icons/maskable-512.png: the tile to its edges, which Android masks to its launcher's shape;
// - apple-touch-icon.png (180 px): the tile to its edges, which iOS rounds itself.
import { execFileSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';

const root = join(import.meta.dirname, '..');
const pub = join(root, 'apps/web/public');
const ROUNDED = join(root, 'docs/brand/moss-pen-light.svg');
const FULL = join(root, 'docs/brand/moss-pen-full-bleed.svg');

/** @type {Array<[string, string, number]>} */
const OUTPUTS = [
  [ROUNDED, 'icons/icon-192.png', 192],
  [ROUNDED, 'icons/icon-512.png', 512],
  [FULL, 'icons/maskable-512.png', 512],
  [FULL, 'apple-touch-icon.png', 180],
];

mkdirSync(join(pub, 'icons'), { recursive: true });
for (const [svg, name, size] of OUTPUTS) {
  execFileSync(
    'sips',
    ['-s', 'format', 'png', '-z', String(size), String(size), svg, '--out', join(pub, name)],
    {
      stdio: 'ignore',
    },
  );
  console.log(`wrote apps/web/public/${name}`);
}
