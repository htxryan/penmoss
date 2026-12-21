/**
 * The block types the note's editor offers (PEN-296 T10, P10): each plugin block that is on, as
 * the editor's `PluginBlock`. Every platform reads them from here.
 */
import type { BlockManifest, BlockPicture } from './manifest';
import type { PluginRegistry, RegisteredPlugin } from './registry';

/** A block type the editor offers, with the plugin and file that edit it. */
export interface PluginBlockType {
  /** `<plugin id>/<block id>`. */
  readonly id: string;
  readonly name: string;
  readonly source: string;
  readonly picture: BlockPicture;
  readonly insert: {
    readonly title: string;
    readonly command?: string;
    readonly keywords: readonly string[];
  };
  /**
   * Its slash-menu item's id: derived from `insert.command` (`editor.insert.<slug>` -> `<slug>`)
   * when declared by a built-in plugin, else `plugin-` and its own id in the letters, digits and
   * dashes an item's id has on every platform (at most 40).
   */
  readonly item: string;
  readonly plugin: RegisteredPlugin;
  readonly block: BlockManifest;
}

const INSERT_COMMAND_PREFIX = 'editor.insert.';

/** Slash-menu item id derived from a built-in `editor.insert.<slug>` command, or null. */
function insertItemIdFromCommand(command: string | undefined): string | null {
  return command?.startsWith(INSERT_COMMAND_PREFIX)
    ? command.slice(INSERT_COMMAND_PREFIX.length)
    : null;
}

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

/** Every block type of a plugin that is on, in the order the plugins are listed. */
export function blockTypes(registry: PluginRegistry): PluginBlockType[] {
  return [...registry.blocks().values()].map(({ plugin, block }) => {
    const id = `${plugin.id}/${block.id}`;
    return {
      id,
      name: block.name,
      source: block.source,
      picture: block.picture,
      insert: {
        title: block.insert.title,
        ...(block.insert.command ? { command: block.insert.command } : {}),
        keywords: block.insert.keywords ?? [],
      },
      item: insertItemIdFromCommand(block.insert.command) ?? blockItemId(id),
      plugin,
      block,
    };
  });
}
