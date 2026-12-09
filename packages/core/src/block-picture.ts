/**
 * The picture of a block an agent made or changed (PEN-296 T5): the MCP server can't draw a
 * block (only its plug-in's editor can), so it links this one picture, the same bytes in every
 * notebook. An app with the block's plug-in on sees its path and draws the block again, headless,
 * when the note opens; until then, every client and GitHub show this.
 */

/** The placeholder's SVG, byte for byte. */
export const BLOCK_PLACEHOLDER_SVG =
  '<svg xmlns="http://www.w3.org/2000/svg" width="640" height="200" viewBox="0 0 640 200"><rect x="1" y="1" width="638" height="198" rx="8" fill="#f6f6f4" stroke="#b9b9b4" stroke-dasharray="6 6"/><text x="320" y="106" font-family="system-ui, sans-serif" font-size="16" fill="#6b6b66" text-anchor="middle">Open this note in Penmoss to draw this block.</text></svg>';

/** Its SHA-256: `attachments/<this>.svg` (`block-picture.test.ts` checks it). */
export const BLOCK_PLACEHOLDER_SHA256 =
  '434c88d495ef593652bd10977b99589cae96489ccb09b1f6f2a9e5d156f376ba';

/** Its attachment path. */
export const BLOCK_PLACEHOLDER_PATH = `attachments/${BLOCK_PLACEHOLDER_SHA256}.svg`;

/** Whether a picture's path is the placeholder (relative prefixes allowed: `../attachments/…`). */
export function isBlockPlaceholder(path: string): boolean {
  return path.endsWith(BLOCK_PLACEHOLDER_PATH);
}
