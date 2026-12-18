/**
 * Plugin API 2 in the note's page on Android (PEN-367, PEN-364, PEN-361), as
 * apps/web/src/plugins/plugin-services.ts is the Mac's: each plugin's service frame, unseen in
 * this page, started when first needed; the editor's suggesters; and the actions that apply at
 * the caret, which the app lists in the Block menu and runs by name. The plugins, their settings
 * on this phone and the notebook's time zone come from the app (`blockPlugins`).
 */
import type { Editor } from '@tiptap/core';
import type { PluginEditorServices } from '@penmoss/editor';
import { actionApplies, runPluginAction } from '@penmoss/editor';
import { DEFAULT_TIME_ZONE, isTimeZone } from '@penmoss/core/periodic';
import {
  checkCodeBlockAnswer,
  checkNoteFieldAnswer,
  codeBlockPlugins,
  editorContributions,
  featuresOn,
  noteFieldPlugins,
  pluginClock,
  serviceSuggesters,
  ServicePool,
  settingValues,
  type CodeBlockRequest,
  type RegisteredPlugin,
  type TemplatePlugin,
} from '@penmoss/plugins';
import { mountServiceFrame, startServiceFrame, type FramePlatform } from '@penmoss/plugins/frame';
import { registryOf } from './blocks';
import { shippedAssets } from './plugin-bundle';
import type { PluginActionOffer } from './from-editor';
import type { BlockPluginEntry } from './plugin-protocol';

export interface EditorPluginHooks {
  readonly platform: FramePlatform;
  readonly document: Document;
  /** Says what went wrong, as the note screen's notice. */
  notice(message: string): void;
}

export interface AndroidEditorPlugins {
  readonly services: PluginEditorServices;
  /** The plugins on here, their settings and the notebook's time zone, as the app says. */
  setPlugins(entries: readonly BlockPluginEntry[], timeZone: string | undefined): void;
  /** The actions that apply at the caret, in the plugins' order. */
  offered(editor: Editor): PluginActionOffer[];
  /** Runs an action on the note, as one undo step; says what went wrong as a notice. */
  run(editor: Editor, pluginId: string, actionId: string): Promise<void>;
  /** The plugins on that fill templates or choose folder templates (PEN-363), asked by name. */
  templatePlugins(): TemplatePlugin[];
  /** The notebook's time zone, as the app says. */
  timeZone(): string;
  /** The app's features the plugins on here turn on (PEN-389), such as `noteKeys`. */
  features(): ReadonlySet<string>;
  /** The note facts the plugins on here work out (Token Count's, PEN-389), each by key. */
  noteFields(): readonly { readonly key: string; readonly title: string }[];
  /** A plugin's note fact from the note's text; null when it can't say. */
  askNoteField(key: string, text: string): Promise<string | null>;
}

/** How long a plugin may take to draw a code block (Mermaid's first diagram loads Mermaid). */
const CODE_BLOCK_TIMEOUT_MS = 30_000;

export function androidEditorPlugins(hooks: EditorPluginHooks): AndroidEditorPlugins {
  let on: readonly RegisteredPlugin[] = [];
  let files: ReadonlyMap<string, ReadonlyMap<string, Uint8Array>> = new Map();
  let settings: ReadonlyMap<string, Readonly<Record<string, string | boolean>>> = new Map();
  let timeZone = DEFAULT_TIME_ZONE;
  const listeners = new Set<() => void>();

  const valuesOf = (pluginId: string) => {
    const plugin = on.find((each) => each.id === pluginId);
    return plugin ? settingValues(plugin.manifest.settings, settings.get(pluginId)) : {};
  };

  const pool = new ServicePool({
    start: async ({ manifest }) => {
      const plugin = on.find((each) => each.id === manifest.id);
      if (!plugin || !manifest.service) throw new Error(`${manifest.name} is off`);
      const assets = plugin.shipped ? shippedAssets(plugin.id) : null;
      if (plugin.shipped && !assets) throw new Error('The app is missing its files');
      return startServiceFrame({
        ...(assets ? { assets } : { files: files.get(plugin.id) ?? new Map<string, Uint8Array>() }),
        platform: hooks.platform,
        plugin: { id: plugin.id, name: manifest.name },
        grant: { network: manifest.network },
        entry: manifest.service,
        settings: () => valuesOf(plugin.id),
      });
    },
    mount: (url, plugin) => mountServiceFrame(hooks.document, url, plugin.manifest.id),
  });

  const services: PluginEditorServices = {
    // PEN-389: the code blocks the plugins on draw (Mermaid's diagrams), as on the Mac.
    codeBlocks: () => [...codeBlockPlugins(on).values()].map(({ block }) => block),
    renderCodeBlock: async (language, text, theme) => {
      const found = codeBlockPlugins(on).get(language);
      if (!found) return { error: 'Its plugin is off' };
      const answer = await pool.request(
        found.plugin,
        'codeblock:render',
        {
          language,
          source: text,
          colours: theme.colours,
          dark: theme.dark,
          settings: valuesOf(found.plugin.id),
        } satisfies CodeBlockRequest,
        CODE_BLOCK_TIMEOUT_MS,
      );
      return checkCodeBlockAnswer(answer) ?? { error: 'Its plugin gave no picture' };
    },
    suggesters: () =>
      serviceSuggesters(on, {
        request: (plugin, name, data) => pool.request(plugin, name, data),
        asked: (plugin) => ({ ...pluginClock(timeZone), settings: valuesOf(plugin.manifest.id) }),
      }),
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };

  return {
    services,
    setPlugins(entries, zone) {
      const read = registryOf(entries);
      on = read.registry.on();
      files = read.files;
      settings = new Map(entries.map((entry) => [entry.pluginId, entry.settings ?? {}]));
      timeZone = zone && isTimeZone(zone) ? zone : DEFAULT_TIME_ZONE;
      pool.keepOnly(new Set(on.map((plugin) => plugin.id)));
      for (const listener of listeners) listener();
    },
    offered(editor) {
      if (editor.isDestroyed) return [];
      return editorContributions(on)
        .actions.filter(({ action }) => actionApplies(editor.state, action.scope))
        .map(({ plugin, action }) => ({
          plugin: plugin.manifest.id,
          id: action.id,
          title: action.title,
        }));
    },
    templatePlugins() {
      return on
        .filter((plugin) => plugin.manifest.templates)
        .map((plugin) => ({
          manifest: plugin.manifest,
          ask: (name: string, data: Readonly<Record<string, unknown>>) =>
            pool.request(plugin, name, {
              ...data,
              ...pluginClock(timeZone),
              settings: valuesOf(plugin.id),
            }),
        }));
    },
    timeZone: () => timeZone,
    features: () => featuresOn(on),
    noteFields: () => noteFieldPlugins(on).map(({ key, field }) => ({ key, title: field.title })),
    async askNoteField(key, text) {
      const found = noteFieldPlugins(on).find((each) => each.key === key);
      if (!found) return null;
      const answer = await pool
        .request(found.plugin, `field:${found.field.id}`, {
          text,
          ...pluginClock(timeZone),
          settings: valuesOf(found.plugin.id),
        })
        .catch(() => null);
      return checkNoteFieldAnswer(answer);
    },
    async run(editor, pluginId, actionId) {
      const plugin = on.find((each) => each.id === pluginId);
      const action = plugin?.manifest.actions.find((each) => each.id === actionId);
      if (!plugin || !action) return;
      const problem = await runPluginAction(editor, action.scope, (asked) =>
        pool.request(plugin, `action:${action.id}`, {
          ...asked,
          ...pluginClock(timeZone),
          settings: valuesOf(plugin.id),
        }),
      );
      if (problem !== null)
        hooks.notice(`${plugin.manifest.name} couldn’t ${action.title}: ${problem}`);
    },
  };
}
