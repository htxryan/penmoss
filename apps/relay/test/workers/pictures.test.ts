/**
 * A note's picture scaled down in workerd (A1784): Photon's WebAssembly loads in the Worker as a
 * module, as the relay's read_attachment needs it.
 */
import { PhotonImage } from '@cf-wasm/photon';
import { describe, expect, it } from 'vitest';
import { showPicture, usePictures } from '@penmoss/git-notebook/pictures';

usePictures(() => import('@cf-wasm/photon'));

describe('pictures in the Worker', () => {
  it('scales a picture down and cuts out a region', async () => {
    const image = new PhotonImage(new Uint8Array(4000 * 1000 * 4).fill(180), 4000, 1000);
    const png = image.get_bytes();
    image.free();
    expect(await showPicture(png, 'image/png')).toMatchObject({
      mimeType: 'image/png',
      shownWidth: 2576,
      shownHeight: 644,
    });
    expect(await showPicture(png, 'image/png', [0, 0, 25, 100])).toMatchObject({
      shownWidth: 1000,
      shownHeight: 1000,
    });
  });
});
