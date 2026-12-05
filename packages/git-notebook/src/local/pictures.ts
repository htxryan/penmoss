/**
 * A note's picture as an agent is shown it (PEN-280, A1784): whole and small enough, as it is;
 * otherwise scaled down to what Claude reads (2576 px on the long edge, 3.75 megapixels) and
 * encoded again under the 3.75 MB a picture may be. `region`, a part in percent of the picture,
 * is cut out first, so a detail too small in the whole picture is seen at its full resolution.
 *
 * Photon, Rust's `image` in WebAssembly, decodes and encodes on every host the server runs on:
 * Node (the CLI and the Mac app, its WebAssembly inlined) and the relay's Worker (its `.wasm`
 * module). The host hands it over (`usePictures`), and it loads on the first picture: the web
 * app and Android's editor bundle this package too, and never import it.
 */

/** Photon's module, as the host loads it. */
export type Photon = typeof import('@cf-wasm/photon');

let loadPhoton: (() => Promise<Photon>) | null = null;

/** The host's Photon, for `showPicture`: the CLI and the relay give it; without it, none. */
export function usePictures(load: () => Promise<Photon>): void {
  loadPhoton = load;
}

/** The most bytes a picture an agent is shown may be (5 MB once in base64). */
export const MAX_PICTURE_BYTES = 3_750_000;
/** The most Claude reads of a picture: longer edges and more pixels are scaled down. */
const MAX_EDGE = 2576;
const MAX_PIXELS = 3_750_000;
/** JPEG quality for a picture that is too big as PNG, then the last try. */
const JPEG_QUALITY = [85, 70] as const;

/** A part of a picture: [left, top, right, bottom] in percent of its width and height. */
export type Region = readonly [number, number, number, number];

export interface ShownPicture {
  readonly bytes: Uint8Array;
  readonly mimeType: string;
  /** The picture's own size. */
  readonly width: number;
  readonly height: number;
  /** The size the agent is shown: of the region when there is one, after scaling. */
  readonly shownWidth: number;
  readonly shownHeight: number;
}

/** The region's problem in words an agent can act on, or null when it is a region. */
export function regionProblem(region: readonly number[]): string | null {
  const [left, top, right, bottom] = region;
  if (
    region.length !== 4 ||
    left === undefined ||
    top === undefined ||
    right === undefined ||
    bottom === undefined
  ) {
    return 'region must be four numbers: [left, top, right, bottom] in percent.';
  }
  if (left >= right || top >= bottom) {
    return 'region must have left below right and top below bottom, e.g. [50, 0, 100, 50].';
  }
  return null;
}

/**
 * The picture to show, or null when it can't be decoded here: the caller shows it as it is when
 * it is small enough, and says so when not.
 */
export async function showPicture(
  bytes: Uint8Array,
  contentType: string,
  region?: Region,
): Promise<ShownPicture | null> {
  if (!loadPhoton) return null;
  let photon: Photon;
  try {
    photon = await loadPhoton();
  } catch {
    return null;
  }
  let image: InstanceType<typeof photon.PhotonImage>;
  try {
    image = photon.PhotonImage.new_from_byteslice(bytes);
  } catch {
    return null;
  }
  const made: { free(): void }[] = [image];
  try {
    const width = image.get_width();
    const height = image.get_height();
    let part = image;
    if (region) {
      const [left, top, right, bottom] = region;
      const x1 = Math.floor((left / 100) * width);
      const y1 = Math.floor((top / 100) * height);
      const x2 = Math.max(x1 + 1, Math.ceil((right / 100) * width));
      const y2 = Math.max(y1 + 1, Math.ceil((bottom / 100) * height));
      part = photon.crop(image, x1, y1, x2, y2);
      made.push(part);
    }
    const partWidth = part.get_width();
    const partHeight = part.get_height();
    const scale = Math.min(
      1,
      MAX_EDGE / Math.max(partWidth, partHeight),
      Math.sqrt(MAX_PIXELS / (partWidth * partHeight)),
    );
    if (!region && scale === 1 && bytes.length <= MAX_PICTURE_BYTES) {
      return {
        bytes,
        mimeType: contentType,
        width,
        height,
        shownWidth: width,
        shownHeight: height,
      };
    }
    let shown = part;
    if (scale < 1) {
      shown = photon.resize(
        part,
        Math.max(1, Math.floor(partWidth * scale)),
        Math.max(1, Math.floor(partHeight * scale)),
        photon.SamplingFilter.Triangle,
      );
      made.push(shown);
    }
    const size = {
      width,
      height,
      shownWidth: shown.get_width(),
      shownHeight: shown.get_height(),
    };
    // A screenshot keeps its sharp edges as PNG; a photo, or a PNG too big, goes as JPEG.
    if (contentType !== 'image/jpeg') {
      const png = shown.get_bytes();
      if (png.length <= MAX_PICTURE_BYTES) return { bytes: png, mimeType: 'image/png', ...size };
    }
    for (const quality of JPEG_QUALITY) {
      const jpeg = shown.get_bytes_jpeg(quality);
      if (jpeg.length <= MAX_PICTURE_BYTES) return { bytes: jpeg, mimeType: 'image/jpeg', ...size };
    }
    return null;
  } catch {
    return null;
  } finally {
    for (const each of made) each.free();
  }
}
