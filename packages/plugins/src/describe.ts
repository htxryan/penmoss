/**
 * The words Settings → Plug-Ins and Turn On… say about a plug-in (PEN-296), one source for the
 * Mac and Android (Android's screens read `describeRegistry` from the engine page).
 */
import { networkWords, permissionWords } from './state';
import { blockTypes, DRAWING_ITEM } from './blocks';
import { originVersion, type PluginOrigin } from './origin';
import type { PluginRegistry, RegisteredPlugin } from './registry';

/** What a plug-in adds, in a few words: “Page items, 1 command”. */
export function pluginAdds(plugin: RegisteredPlugin): string {
  const m = plugin.manifest;
  const parts: string[] = [];
  for (const kind of m.kinds) parts.push(`${kind.name} items`);
  for (const block of m.blocks) parts.push(`${block.name} blocks`);
  const count = (n: number, one: string, many: string) => (n === 1 ? `1 ${one}` : `${n} ${many}`);
  if (m.commands.length) parts.push(count(m.commands.length, 'command', 'commands'));
  if (m.panels.length) parts.push(count(m.panels.length, 'panel', 'panels'));
  if (m.tools.length) parts.push(count(m.tools.length, 'agent tool', 'agent tools'));
  return parts.join(', ');
}

/** Each thing a plug-in may reach, as Turn On… lists it. */
export function pluginAsks(plugin: RegisteredPlugin): string[] {
  return [
    ...plugin.manifest.permissions.map(permissionWords),
    ...plugin.manifest.network.map(networkWords),
  ];
}

/** One plug-in as a client's screens show it. */
interface PluginSummary {
  readonly id: string;
  readonly name: string;
  readonly version: string;
  readonly author: string;
  readonly description: string;
  readonly shipped: boolean;
  readonly folder: string | null;
  /** Where Install from GitHub took it from (PEN-296 T9), and that version's name. */
  readonly origin: (PluginOrigin & { readonly version: string }) | null;
  readonly status: 'on' | 'off' | 'paused';
  readonly adds: string;
  readonly asks: readonly string[];
  readonly permissions: readonly string[];
  readonly network: readonly string[];
  readonly kinds: readonly {
    readonly kind: string;
    readonly id: string;
    readonly name: string;
    readonly icon: string;
    readonly extension: string;
    readonly newTitle: string | null;
    /** How its viewer shows an item (Pages' Preview, Side by Side, Source). */
    readonly views: readonly {
      readonly id: string;
      readonly title: string;
      readonly wide: boolean;
    }[];
    /**
     * New <Kind>… asks what it should be, for an agent to make (A1874): the kind has a guide
     * for agents (Pages' guide.md).
     */
    readonly describable: boolean;
  }[];
  /** Its block types' ids (PEN-296 T10): the note's page asks for its files when it has any. */
  readonly blocks: readonly string[];
  /**
   * Its block types as the palette offers them (PEN-296 T5; Android's Search actions): the
   * `Insert: …` title and the slash item that inserts one. Excalidraw's has a command of its own.
   */
  readonly inserts: readonly { readonly title: string; readonly item: string }[];
}

export interface RegistrySummary {
  readonly plugins: readonly PluginSummary[];
  readonly broken: readonly { readonly folder: string; readonly problems: readonly string[] }[];
}

/** The registry as plain JSON, for Android's Kotlin. */
export function describeRegistry(registry: PluginRegistry): RegistrySummary {
  return {
    plugins: registry.plugins.map((plugin) => ({
      id: plugin.id,
      name: plugin.manifest.name,
      version: plugin.manifest.version,
      author: plugin.manifest.author,
      description: plugin.manifest.description,
      shipped: plugin.shipped,
      folder: plugin.folder ?? null,
      origin: plugin.origin ? { ...plugin.origin, version: originVersion(plugin.origin) } : null,
      status: plugin.status,
      adds: pluginAdds(plugin),
      asks: pluginAsks(plugin),
      permissions: plugin.manifest.permissions,
      network: plugin.manifest.network,
      kinds: plugin.manifest.kinds.map((kind) => ({
        kind: `${plugin.id}/${kind.id}`,
        id: kind.id,
        name: kind.name,
        icon: kind.icon,
        extension: kind.extension,
        newTitle: kind.new?.title ?? null,
        views: (kind.views ?? []).map((view) => ({
          id: view.id,
          title: view.title,
          wide: view.wide === true,
        })),
        describable: kind.agentGuide !== undefined,
      })),
      blocks: plugin.manifest.blocks.map((block) => block.id),
      inserts: blockTypes(registry)
        .filter((type) => type.plugin.id === plugin.id && type.item !== DRAWING_ITEM)
        .map((type) => ({ title: `Insert: ${type.insert.title}`, item: type.item })),
    })),
    broken: registry.broken.map((broken) => ({
      folder: broken.folder,
      problems: broken.problems.map((p) => `${p.field}: ${p.message}`),
    })),
  };
}
