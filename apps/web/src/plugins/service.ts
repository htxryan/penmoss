/**
 * Each notebook's plugins in the web app (PEN-296 T2): the shipped ones and the notebook's
 * `.penmoss/plugins/` folders, merged into one registry with this device's turned-on state (P4).
 * Both are kept in `localStorage` under the notebook's id: the state because it belongs to this
 * device, the folders' manifests because the window that runs the notebook's engine reads them
 * after each sync and every other window of this Mac follows through the `storage` event.
 */
import {
  forget,
  frameGrant,
  keepOnceOn,
  parsePageGrants,
  type PageGrant,
  PluginRegistry,
  SHIPPED,
  parseStates,
  turnOff,
  turnOn,
  type Manifest,
  type NotebookPluginSource,
  type PluginGrant,
  type PluginStates,
} from '@penmoss/plugins';
import { DAD_JOKES_SETTING } from '@penmoss/core/settings';
import { deviceStorage } from '../shell/device-pref';
import type { KeyValueStore } from '../shell/key-value';

/** Where a notebook's plugin state is kept on this device. */
export const pluginStateKey = (notebookId: string): string => `penmoss.plugins.${notebookId}`;
/** Where its pages' grants on this device are kept (PEN-297 T7). */
const pageGrantsKey = (notebookId: string): string => `penmoss.pluginPages.${notebookId}`;
/** Where its plugin folders' manifests, as last read at its head, are kept. */
const pluginFoldersKey = (notebookId: string): string => `penmoss.pluginFolders.${notebookId}`;

/**
 * Set once this device has kept Pages and Excalidraw on in the notebooks it had when every plugin
 * began off (Ryan's answer, 18 Dec 2026); notebooks added since start with every plugin off.
 */
export const BEGAN_OFF_KEY = 'penmoss.pluginsBeganOff';
/** Where this device notes that Dad Jokes followed the old Dad Jokes setting once (PEN-389). */
const JOKES_KEPT_KEY = 'penmoss.dadJokesKept';
const DAD_JOKES_ID = 'app.penmoss.dad-jokes';

const SHIPPED_ONLY = new PluginRegistry(SHIPPED, [], {});

function parseSources(stored: string | null): NotebookPluginSource[] {
  if (!stored) return [];
  try {
    const json: unknown = JSON.parse(stored);
    if (!Array.isArray(json)) return [];
    return json.filter(
      (entry): entry is NotebookPluginSource =>
        !!entry &&
        typeof entry === 'object' &&
        typeof (entry as NotebookPluginSource).folder === 'string' &&
        (typeof (entry as NotebookPluginSource).manifest === 'string' ||
          (entry as NotebookPluginSource).manifest === null),
    );
  } catch {
    return [];
  }
}

export interface PluginServiceOptions {
  readonly storage?: () => KeyValueStore | null;
}

export class PluginService {
  private readonly registries = new Map<string, PluginRegistry>();
  /** What a refusing storage could not keep, for this page. */
  private readonly kept = new Map<string, string>();
  private readonly listeners = new Set<() => void>();
  private readonly storage: () => KeyValueStore | null;

  constructor(options: PluginServiceOptions = {}) {
    this.storage = options.storage ?? deviceStorage;
    if (typeof window !== 'undefined' && !options.storage) {
      // Another window of this Mac turned one on, or read a notebook's folders.
      window.addEventListener('storage', (event) => {
        if (event.key === null || event.key.startsWith('penmoss.plugin')) this.changed();
      });
    }
  }

  /**
   * A notebook's registry as it is now (the same object until something changes). Without a
   * notebook, the shipped plugins alone.
   */
  registryFor = (notebookId: string | null | undefined): PluginRegistry => {
    if (!notebookId) return SHIPPED_ONLY;
    let registry = this.registries.get(notebookId);
    if (!registry) {
      registry = new PluginRegistry(
        SHIPPED,
        parseSources(this.read(pluginFoldersKey(notebookId))),
        parseStates(this.read(pluginStateKey(notebookId))),
      );
      this.registries.set(notebookId, registry);
    }
    return registry;
  };

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  /** The notebook's plugin folders, read at its head after a sync. */
  setNotebookPlugins(notebookId: string, sources: readonly NotebookPluginSource[]): void {
    const text = JSON.stringify(sources);
    const key = pluginFoldersKey(notebookId);
    if ((this.read(key) ?? '[]') === text) return;
    this.write(key, sources.length > 0 ? text : null);
  }

  /** The notebook's plugin folders as last read at its head (Same Plugins, PEN-338). */
  sourcesOf(notebookId: string): NotebookPluginSource[] {
    return parseSources(this.read(pluginFoldersKey(notebookId)));
  }

  /**
   * Same Plugins in Every Notebook (PEN-338): `to`'s states on this device become `from`'s.
   * Nothing is written when they already match.
   */
  copyStates(from: string, to: string): void {
    const text = this.read(pluginStateKey(from));
    if ((this.read(pluginStateKey(to)) ?? null) === (text ?? null)) return;
    this.write(pluginStateKey(to), text);
  }

  /**
   * The first time this device lists its notebooks after every plugin began off: in each, Pages
   * and Excalidraw stay on as they were (unless turned off), so no one's pages or drawings go.
   * Later lists, and notebooks added since, change nothing.
   */
  keepOnceOnIn(notebookIds: readonly string[]): void {
    if (this.read(BEGAN_OFF_KEY) !== null) return;
    for (const id of notebookIds) {
      const states = this.states(id);
      const kept = keepOnceOn(states, SHIPPED);
      if (kept !== states) this.save(id, kept);
    }
    this.write(BEGAN_OFF_KEY, '1');
  }

  /**
   * Once on this device (PEN-389): Dad Jokes off in the Primary Notebook where the person had
   * turned jokes off (`home.dadJokes`, the setting its switch replaced). Called with the Primary
   * Notebook's settings once they're read.
   */
  keepJokesOff(notebookId: string, settings: Readonly<Record<string, unknown>>): void {
    if (this.read(JOKES_KEPT_KEY) !== null) return;
    if (settings[DAD_JOKES_SETTING] === false) this.turnOff(notebookId, DAD_JOKES_ID);
    this.write(JOKES_KEPT_KEY, '1');
  }

  turnOn(notebookId: string, manifest: Manifest): void {
    this.save(notebookId, turnOn(this.states(notebookId), manifest));
  }

  turnOff(notebookId: string, id: string): void {
    this.save(notebookId, turnOff(this.states(notebookId), id));
  }

  /** What a plugin's frames may reach in a notebook on this device; null unless it is on. */
  grantOf(
    notebookId: string,
    pluginId: string,
  ): Pick<PluginGrant, 'permissions' | 'network'> | null {
    const plugin = this.registryFor(notebookId).get(pluginId);
    return plugin ? frameGrant(plugin.manifest, plugin.shipped, this.states(notebookId)) : null;
  }

  /** Forgets a removed plugin's state here. */
  forget(notebookId: string, id: string): void {
    this.save(notebookId, forget(this.states(notebookId), id));
  }

  /** A page's grant on this device, if it was ever answered (PEN-297 T7). */
  pageGrant(notebookId: string, pageId: string): PageGrant | undefined {
    return parsePageGrants(this.read(pageGrantsKey(notebookId)))[pageId];
  }

  /** Keeps a page's grant on this device: the prompt's answer, or Page Permissions…'. */
  setPageGrant(notebookId: string, pageId: string, grant: PageGrant): void {
    const grants = { ...parsePageGrants(this.read(pageGrantsKey(notebookId))), [pageId]: grant };
    this.write(pageGrantsKey(notebookId), JSON.stringify(grants));
  }

  private states(notebookId: string): PluginStates {
    return parseStates(this.read(pluginStateKey(notebookId)));
  }

  private save(notebookId: string, states: PluginStates): void {
    this.write(pluginStateKey(notebookId), JSON.stringify(states));
  }

  private read(key: string): string | null {
    if (this.kept.has(key)) return this.kept.get(key) ?? null;
    try {
      return this.storage()?.getItem(key) ?? null;
    } catch {
      return null;
    }
  }

  private write(key: string, text: string | null): void {
    try {
      const store = this.storage();
      if (!store) throw new Error('No storage');
      if (text === null) store.removeItem(key);
      else store.setItem(key, text);
      this.kept.delete(key);
    } catch {
      // Private mode: the choice lasts for this page only.
      this.kept.set(key, text ?? '');
    }
    this.changed();
  }

  private changed(): void {
    this.registries.clear();
    for (const listener of this.listeners) listener();
  }
}

/** The app's one plugin service. */
export const plugins = new PluginService();
