/**
 * The plugins a notebook has (T2): the ones shipped with the app and the folders in its
 * `.penmoss/plugins/`, each with its status on this device. Kinds, commands, panels and blocks are
 * read from here; a kind whose plugin is missing or off still lists, with a fallback name.
 */
import { isPluginKind, pluginOfKind, type PluginKind } from '@penmoss/model/item';
import {
  MANIFEST_FILE,
  parseManifest,
  type BaseViewManifest,
  type BlockManifest,
  type CommandManifest,
  type KindIcon,
  type KindManifest,
  type Manifest,
  type ManifestProblem,
  type PanelManifest,
} from './manifest';
import { parseOrigin, type PluginOrigin } from './origin';
import { pluginStatus, type PluginStates, type PluginStatus } from './state';

/** A plugin folder read from the notebook: its folder name and its manifest's text. */
export interface NotebookPluginSource {
  readonly folder: string;
  readonly manifest: string | null;
  /** Its `penmoss-origin.json`'s text, when Install from GitHub put it there (T9). */
  readonly origin?: string | null;
}

export interface RegisteredPlugin {
  readonly id: string;
  readonly manifest: Manifest;
  readonly shipped: boolean;
  /** The folder in `.penmoss/plugins/` (notebook plugins only). */
  readonly folder?: string;
  /** Where Install from GitHub took it from (T9). */
  readonly origin?: PluginOrigin;
  readonly status: PluginStatus;
}

/** A folder in `.penmoss/plugins/` that can't load, and why. */
export interface BrokenPlugin {
  readonly folder: string;
  readonly problems: readonly ManifestProblem[];
}

/** A kind as lists and screens show it. */
export interface KindInfo {
  readonly kind: PluginKind;
  readonly name: string;
  readonly icon: KindIcon;
  /** The plugin's name, or its id when it isn't here. */
  readonly pluginName: string;
  readonly pluginId: string;
  /** The plugin is here and on. */
  readonly on: boolean;
  /** The plugin is here (on or not). */
  readonly known: boolean;
  readonly manifest?: KindManifest;
}

function capitalise(word: string): string {
  return word
    .split('-')
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(' ');
}

export class PluginRegistry {
  readonly plugins: readonly RegisteredPlugin[];
  readonly broken: readonly BrokenPlugin[];
  private readonly byId: ReadonlyMap<string, RegisteredPlugin>;

  constructor(
    shipped: readonly Manifest[],
    notebook: readonly NotebookPluginSource[],
    states: PluginStates,
  ) {
    const plugins: RegisteredPlugin[] = shipped.map((manifest) => ({
      id: manifest.id,
      manifest,
      shipped: true,
      status: pluginStatus(manifest, true, states),
    }));
    const broken: BrokenPlugin[] = [];
    const ids = new Set(plugins.map((p) => p.id));
    for (const source of [...notebook].sort((a, b) => (a.folder < b.folder ? -1 : 1))) {
      if (source.manifest === null) {
        broken.push({
          folder: source.folder,
          problems: [{ field: MANIFEST_FILE, message: 'is missing' }],
        });
        continue;
      }
      let json: unknown;
      try {
        json = JSON.parse(source.manifest);
      } catch (error) {
        broken.push({
          folder: source.folder,
          problems: [{ field: MANIFEST_FILE, message: `isn't JSON (${(error as Error).message})` }],
        });
        continue;
      }
      const result = parseManifest(json);
      if (!result.ok) {
        broken.push({ folder: source.folder, problems: result.problems });
        continue;
      }
      if (ids.has(result.manifest.id)) {
        broken.push({
          folder: source.folder,
          problems: [
            { field: 'id', message: `“${result.manifest.id}” is taken by another plugin` },
          ],
        });
        continue;
      }
      ids.add(result.manifest.id);
      const origin = parseOrigin(source.origin);
      plugins.push({
        id: result.manifest.id,
        manifest: result.manifest,
        shipped: false,
        folder: source.folder,
        ...(origin ? { origin } : {}),
        status: pluginStatus(result.manifest, false, states),
      });
    }
    this.plugins = plugins;
    this.broken = broken;
    this.byId = new Map(plugins.map((p) => [p.id, p]));
  }

  get(id: string): RegisteredPlugin | undefined {
    return this.byId.get(id);
  }

  /** The plugins that are on here. */
  on(): RegisteredPlugin[] {
    return this.plugins.filter((p) => p.status === 'on');
  }

  /** How a kind shows: its plugin's name and icon, or a fallback from the kind's id. */
  kind(kind: string): KindInfo | null {
    if (!isPluginKind(kind)) return null;
    const pluginId = pluginOfKind(kind);
    const kindId = kind.slice(pluginId.length + 1);
    const plugin = this.byId.get(pluginId);
    const manifest = plugin?.manifest.kinds.find((k) => k.id === kindId);
    if (plugin && manifest) {
      return {
        kind,
        name: manifest.name,
        icon: manifest.icon,
        pluginName: plugin.manifest.name,
        pluginId,
        on: plugin.status === 'on',
        known: true,
        manifest,
      };
    }
    return {
      kind,
      name: capitalise(kindId),
      icon: 'file',
      pluginName: pluginId,
      pluginId,
      on: false,
      known: false,
    };
  }

  /** Every kind that can be made here: its plugin on and the kind with a New command. */
  creatable(): {
    readonly plugin: RegisteredPlugin;
    readonly kind: KindManifest;
    readonly key: PluginKind;
  }[] {
    return this.on().flatMap((plugin) =>
      plugin.manifest.kinds
        .filter((kind) => kind.new)
        .map((kind) => ({ plugin, kind, key: `${plugin.id}/${kind.id}` })),
    );
  }

  /** The commands of plugins that are on, with when respected for the open item's kind. */
  commands(
    openKind?: string,
  ): { readonly plugin: RegisteredPlugin; readonly command: CommandManifest }[] {
    return this.on().flatMap((plugin) =>
      plugin.manifest.commands
        .filter((command) => !command.when || openKind === `${plugin.id}/${command.when.slice(5)}`)
        .map((command) => ({ plugin, command })),
    );
  }

  /** The side-panel tabs of plugins that are on, for the open item's kind. */
  panels(
    openKind?: string,
  ): { readonly plugin: RegisteredPlugin; readonly panel: PanelManifest }[] {
    return this.on().flatMap((plugin) =>
      plugin.manifest.panels
        .filter((panel) => !panel.when || openKind === `${plugin.id}/${panel.when.slice(5)}`)
        .map((panel) => ({ plugin, panel })),
    );
  }

  /** The block types of plugins that are on, by source extension (the first plugin wins). */
  blocks(): ReadonlyMap<
    string,
    { readonly plugin: RegisteredPlugin; readonly block: BlockManifest }
  > {
    const out = new Map<string, { plugin: RegisteredPlugin; block: BlockManifest }>();
    for (const plugin of this.on()) {
      for (const block of plugin.manifest.blocks) {
        if (!out.has(block.source)) out.set(block.source, { plugin, block });
      }
    }
    return out;
  }

  /**
   * The base layouts of plugins (PEN-376), by the type a `.base` file names: the first plugin
   * with a type wins, and `on` says whether it's on here (an off one's views say to turn it on).
   */
  baseViews(): ReadonlyMap<
    string,
    { readonly plugin: RegisteredPlugin; readonly view: BaseViewManifest; readonly on: boolean }
  > {
    const out = new Map<
      string,
      { plugin: RegisteredPlugin; view: BaseViewManifest; on: boolean }
    >();
    // Plugins that are on first, so one that's on wins a type over one that's off.
    const ordered = [...this.on(), ...this.plugins.filter((p) => p.status !== 'on')];
    for (const plugin of ordered) {
      for (const view of plugin.manifest.baseViews) {
        if (!out.has(view.type)) out.set(view.type, { plugin, view, on: plugin.status === 'on' });
      }
    }
    return out;
  }
}
