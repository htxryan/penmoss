/**
 * A block's picture, checked (PEN-296 T10): what every host that stores one asks of it, the apps'
 * editors and the relay's drawing alike. No DOM: the relay's Worker imports it.
 */
import type { BlockPicture } from './manifest';

/** The most a block's source or picture may weigh. */
export const MAX_BLOCK_BYTES = 50 * 1024 * 1024;

const startsWith = (bytes: Uint8Array, at: number, ascii: string) =>
  [...ascii].every((char, i) => bytes[at + i] === char.charCodeAt(0));

/** Whether `bytes` are a picture of `type`: its signature, or an SVG's root element. */
export function isPicture(bytes: Uint8Array, type: BlockPicture): boolean {
  switch (type) {
    case 'png':
      return bytes[0] === 0x89 && startsWith(bytes, 1, 'PNG\r\n\u001a\n');
    case 'webp':
      return startsWith(bytes, 0, 'RIFF') && startsWith(bytes, 8, 'WEBP');
    case 'svg': {
      const head = new TextDecoder().decode(bytes.subarray(0, 4096)).trimStart();
      return /^(?:<\?xml[^>]*>\s*)?(?:<!--[\s\S]*?-->\s*)*(?:<!DOCTYPE[^>]*>\s*)?<svg[\s>]/i.test(
        head,
      );
    }
  }
}
