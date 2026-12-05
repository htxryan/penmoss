import { PhotonImage } from '@cf-wasm/photon';
import { describe, expect, it } from 'vitest';
import { MAX_PICTURE_BYTES, regionProblem, showPicture, usePictures } from '../src/local/pictures';

usePictures(() => import('@cf-wasm/photon'));

/** A PNG of this size: a gradient, or noise that doesn't compress. */
function png(width: number, height: number, noise = false): Uint8Array {
  const pixels = new Uint8Array(width * height * 4);
  let seed = 7;
  for (let i = 0; i < pixels.length; i += 4) {
    const x = (i / 4) % width;
    for (let c = 0; c < 3; c++) {
      seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648;
      pixels[i + c] = noise ? seed % 256 : (x + c * 40) % 256;
    }
    pixels[i + 3] = 255;
  }
  const image = new PhotonImage(pixels, width, height);
  try {
    return image.get_bytes();
  } finally {
    image.free();
  }
}

const sizeOf = (bytes: Uint8Array) => {
  const image = PhotonImage.new_from_byteslice(bytes);
  try {
    return [image.get_width(), image.get_height()];
  } finally {
    image.free();
  }
};

describe('showPicture (PEN-280, A1784)', () => {
  it('shows a picture Claude reads whole as it is', async () => {
    const bytes = png(800, 600);
    const shown = await showPicture(bytes, 'image/png');
    expect(shown?.bytes).toBe(bytes);
    expect(shown).toMatchObject({ width: 800, height: 600, shownWidth: 800, shownHeight: 600 });
  });

  it('scales a picture down to 2576 pixels on the long edge and 3.75 megapixels', async () => {
    const wide = await showPicture(png(4000, 1000), 'image/png');
    expect(wide).toMatchObject({ mimeType: 'image/png', shownWidth: 2576, shownHeight: 644 });
    expect(sizeOf(wide!.bytes)).toEqual([2576, 644]);
    // A phone photo's 12 megapixels: the pixels decide, not the edge.
    const photo = await showPicture(png(4032, 3024), 'image/jpeg');
    expect(photo?.mimeType).toBe('image/jpeg');
    expect(photo!.shownWidth * photo!.shownHeight).toBeLessThanOrEqual(3_750_000);
    expect(photo!.shownWidth).toBe(2236);
  });

  it('cuts out a region at full resolution', async () => {
    const shown = await showPicture(png(4000, 1000), 'image/png', [50, 0, 100, 50]);
    expect(shown).toMatchObject({ width: 4000, height: 1000, shownWidth: 2000, shownHeight: 500 });
    expect(sizeOf(shown!.bytes)).toEqual([2000, 500]);
  });

  it('goes as JPEG when a PNG would be too big', async () => {
    const bytes = png(2000, 1800, true);
    expect(bytes.length).toBeGreaterThan(MAX_PICTURE_BYTES);
    const shown = await showPicture(bytes, 'image/png');
    expect(shown?.mimeType).toBe('image/jpeg');
    expect(shown!.bytes.length).toBeLessThanOrEqual(MAX_PICTURE_BYTES);
    expect(sizeOf(shown!.bytes)).toEqual([2000, 1800]);
  });

  it('answers null for bytes that are not a picture', async () => {
    expect(await showPicture(new Uint8Array([1, 2, 3]), 'image/png')).toBeNull();
  });

  it('says what is wrong with a region', () => {
    expect(regionProblem([0, 0, 100, 100])).toBeNull();
    expect(regionProblem([0, 0, 100])).toContain('four numbers');
    expect(regionProblem([60, 0, 40, 100])).toContain('left below right');
  });
});
