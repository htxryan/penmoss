import { describe, expect, it } from 'vitest';
import { sha256HexText } from '../src/attachments';
import {
  BLOCK_PLACEHOLDER_PATH,
  BLOCK_PLACEHOLDER_SHA256,
  BLOCK_PLACEHOLDER_SVG,
  isBlockPlaceholder,
} from '../src/block-picture';

describe('the picture of a block an agent changed (PEN-296 T5)', () => {
  it('is the bytes its name says', async () => {
    expect(await sha256HexText(BLOCK_PLACEHOLDER_SVG)).toBe(BLOCK_PLACEHOLDER_SHA256);
    expect(isBlockPlaceholder(`../${BLOCK_PLACEHOLDER_PATH}`)).toBe(true);
    expect(isBlockPlaceholder('attachments/0000.svg')).toBe(false);
  });
});
