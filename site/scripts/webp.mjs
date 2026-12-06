// penmoss.app's screenshots as WebP (A1210), for scripts/screenshots.mjs and
// scripts/android-shots.mjs: each PNG encoded with Chromium's own encoder (canvas.toBlob), drawn
// at the kind's size, at the highest quality from 0.92 down that keeps it within the kind's
// budget. Same pixels, same bytes.
/* global Image, document -- the encoder runs in Chromium's page */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { chromium } from '@playwright/test';

/** WebP qualities tried, best first; the first within budget is kept. */
const QUALITIES = [0.92, 0.88, 0.84, 0.8, 0.76, 0.72, 0.68, 0.64, 0.6];

/**
 * Each of `kind`'s images from its PNG in `png` (the same name, `.png`), by its .webp name.
 * @param {string} png @param {import('./images.mjs').Kind} kind
 * @returns {Promise<Map<string, { bytes: Buffer, quality: number }>>}
 */
export async function encode(png, kind) {
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage();
    /** @type {Map<string, { bytes: Buffer, quality: number }>} */
    const out = new Map();
    for (const name of kind.names) {
      const file = path.join(png, name.replace(/\.webp$/, '.png'));
      const data = readFileSync(file).toString('base64');
      let kept = null;
      for (const quality of QUALITIES) {
        const encoded = await page.evaluate(
          async ({ data, quality, width, height }) => {
            const image = new Image();
            image.src = `data:image/png;base64,${data}`;
            await image.decode();
            const canvas = document.createElement('canvas');
            canvas.width = width;
            canvas.height = height;
            const context = canvas.getContext('2d');
            if (context) context.imageSmoothingQuality = 'high';
            context?.drawImage(image, 0, 0, width, height);
            const blob = await new Promise((resolve) =>
              canvas.toBlob(resolve, 'image/webp', quality),
            );
            if (!(blob instanceof Blob) || blob.type !== 'image/webp') return null;
            const bytes = new Uint8Array(await blob.arrayBuffer());
            let text = '';
            for (let i = 0; i < bytes.length; i += 0x8000) {
              text += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
            }
            return {
              b64: btoa(text),
              ratio: image.naturalWidth / image.naturalHeight,
            };
          },
          { data, quality, width: kind.width, height: kind.height },
        );
        if (!encoded) throw new Error('This Chromium cannot encode WebP.');
        if (Math.abs(encoded.ratio - kind.width / kind.height) > 0.005) {
          throw new Error(`${name}: its PNG is not ${kind.width}:${kind.height}.`);
        }
        const bytes = Buffer.from(encoded.b64, 'base64');
        kept = { bytes, quality };
        if (bytes.length <= kind.maxBytes) break;
      }
      if (!kept || kept.bytes.length > kind.maxBytes) {
        throw new Error(
          `${name} is over ${kind.maxBytes} bytes even at quality ${QUALITIES.at(-1)}.`,
        );
      }
      out.set(name, kept);
    }
    return out;
  } finally {
    await browser.close();
  }
}
