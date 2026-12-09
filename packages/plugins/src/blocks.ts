/**
 * The block types the note's editor offers (PEN-296 T10, P10): each plug-in block that is on, as
 * the editor's `BlockType`. Every platform reads them from here.
 */
import type { BlockManifest, BlockPicture } from './manifest';
import type { PluginRegistry, RegisteredPlugin } from './registry';
import { EXCALIDRAW_ID } from './shipped';

/** A block type the editor offers, with the plug-in and file that edit it. */
export interface PluginBlockType {
  /** `<plugin id>/<block id>`. */
  readonly id: string;
  readonly name: string;
  readonly source: string;
  readonly picture: BlockPicture;
  readonly insert: { readonly title: string; readonly keywords: readonly string[] };
  /**
   * Its slash-menu item's id: `drawing` for Excalidraw (A1444), else `plugin-` and its own id in
   * the letters, digits and dashes an item's id has on every platform (at most 40).
   */
  readonly item: string;
  readonly plugin: RegisteredPlugin;
  readonly block: BlockManifest;
}

/** The slash-menu item Excalidraw's drawings have always had (`editor.insert.drawing`). */
export const DRAWING_ITEM = 'drawing';

/** A short, stable hash of `text` (FNV-1a), in base 36. */
function hash(text: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(36);
}

/** A block type's item id: `plugin-com-example-stamps-stamp`, or shortened with a hash. */
export function blockItemId(id: string): string {
  const plain = `plugin-${id.replace(/[^A-Za-z0-9]+/g, '-')}`;
  if (plain.length <= 40) return plain;
  const tail = `-${hash(id)}`;
  return `${plain.slice(0, 40 - tail.length)}${tail}`;
}

/** Every block type of a plug-in that is on, in the order the plug-ins are listed. */
export function blockTypes(registry: PluginRegistry): PluginBlockType[] {
  return [...registry.blocks().values()].map(({ plugin, block }) => {
    const id = `${plugin.id}/${block.id}`;
    return {
      id,
      name: block.name,
      source: block.source,
      picture: block.picture,
      insert: { title: block.insert.title, keywords: block.insert.keywords ?? [] },
      item:
        plugin.id === EXCALIDRAW_ID && block.id === 'excalidraw' ? DRAWING_ITEM : blockItemId(id),
      plugin,
      block,
    };
  });
}
