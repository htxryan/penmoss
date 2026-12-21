/**
 * The plugins on in a notebook, with their files, for agents' tools (PEN-296 T5): the same for
 * every server, the CLI's and the relay's. Penmoss's own carry their small files in the bundle
 * (`SHIPPED_AGENT_FILES`) and read larger ones (a block's view) where the host keeps them; a
 * notebook's are read from its `.penmoss/plugins/` folder.
 */
import type { PluginRegistry } from '../registry';
import { SHIPPED_FOLDERS } from '../shipped';
import {
  agentBlocks,
  agentKinds,
  SHIPPED_AGENT_FILES,
  type AgentBlock,
  type AgentKind,
  type AgentPlugin,
} from './kinds';
import { bestEffort } from '@penmoss/core/best-effort';

/** Where a notebook's own plugins' files are: its engine. */
export interface PluginBundles {
  pluginBundle(folder: string): Promise<ReadonlyMap<string, Uint8Array>>;
}

/** Reads a file of one of Penmoss's own plugins, by its folder and path; null when it can't. */
export type ReadShipped = (folder: string, path: string) => Promise<string | null>;

const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: false });

/** A bundle's text files: pictures and fonts are left out, since no agent reads them. */
function textFiles(bundle: ReadonlyMap<string, Uint8Array>): Map<string, string> {
  const out = new Map<string, string>();
  for (const [path, bytes] of bundle) {
    bestEffort(() => {
      out.set(path, decoder.decode(bytes));
    });
  }
  return out;
}

/** The plugins that are on in `registry`, with their files. */
async function agentPlugins(
  bundles: PluginBundles,
  registry: PluginRegistry,
  readShipped?: ReadShipped,
): Promise<AgentPlugin[]> {
  const out: AgentPlugin[] = [];
  for (const plugin of registry.on()) {
    if (plugin.shipped) {
      const folder = SHIPPED_FOLDERS[plugin.id];
      out.push({
        manifest: plugin.manifest,
        shipped: true,
        files: SHIPPED_AGENT_FILES[plugin.id] ?? new Map(),
        ...(readShipped && folder ? { read: (path: string) => readShipped(folder, path) } : {}),
      });
    } else if (plugin.folder !== undefined) {
      out.push({
        manifest: plugin.manifest,
        shipped: false,
        files: textFiles(await bundles.pluginBundle(plugin.folder)),
      });
    }
  }
  return out;
}

/** What plugins add for agents in one notebook: kinds and block types. */
export interface NotebookAgentSpecs {
  readonly kinds: AgentKind[];
  readonly blocks: AgentBlock[];
}

/** One notebook's kinds and block types (tagged with `notebooks` when several are served). */
export async function notebookAgentSpecs(
  bundles: PluginBundles,
  registry: PluginRegistry,
  notebooks: readonly string[] | null,
  readShipped?: ReadShipped,
): Promise<NotebookAgentSpecs> {
  const plugins = await agentPlugins(bundles, registry, readShipped);
  return { kinds: agentKinds(plugins, notebooks), blocks: agentBlocks(plugins, notebooks) };
}
