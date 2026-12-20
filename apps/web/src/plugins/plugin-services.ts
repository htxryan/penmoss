/**
 * Plugin API 2 in the web app and the Mac app (PEN-367, PEN-364, PEN-361): each notebook's
 * plugins' service frames, their settings in the notebook, what the editor's suggesters ask them,
 * and running an editor action on the note being edited.
 */
import type { CollabEditor, PluginEditorServices } from '@penmoss/editor';
import { runPluginAction } from '@penmoss/editor';
import { pluginSettingKey, timeZoneOf } from '@penmoss/core/settings';
import {
  checkCodeBlockAnswer,
  type CodeBlockRequest,
  checkNoteFieldAnswer,
  codeBlockPlugins,
  noteFieldPlugins,
  notebookPluginValues,
  pluginClock,
  serviceSuggesters,
  ServicePool,
  settingValues,
  withPluginValue,
  type ActionManifest,
  type RegisteredPlugin,
} from '@penmoss/plugins';
import { mountServiceFrame, startServiceFrame } from '@penmoss/plugins/frame';
import type { GitSource } from '../sources/git-source';
import { showToast } from '../toasts/toasts';
import { frameHost, frameTheme, signFrame } from './frame/frames';
import { pluginFiles } from './frame/bundle';
import { plugins } from './service';

// ---------------------------------------------------------------------------
// Settings: the notebook's own (`plugin.<id>`), so they follow it to every device and sync.

/** A plugin's settings in its notebook, each with its chosen value or its default. */
export function pluginValues(
  source: GitSource,
  plugin: RegisteredPlugin,
): Record<string, string | boolean> {
  return settingValues(
    plugin.manifest.settings,
    notebookPluginValues(source.workspace.settings(), plugin.id),
  );
}

/** Chooses one of a plugin's settings in its notebook; the plugin reads it when it next answers. */
export function setPluginValue(
  source: GitSource,
  plugin: RegisteredPlugin,
  settingId: string,
  value: string | boolean,
): void {
  const key = pluginSettingKey(plugin.id);
  const settings = source.workspace.settings();
  const text = withPluginValue(
    plugin.manifest,
    notebookPluginValues(settings, plugin.id),
    settingId,
    value,
  );
  if (settings[key] !== text) source.workspace.setSetting(key, text);
}

// ---------------------------------------------------------------------------
// Service frames, one pool per notebook.

const pools = new Map<string, ServicePool>();

/** The notebook's pool of service frames; plugins turned off stop. */
function servicePool(source: GitSource): ServicePool {
  let pool = pools.get(source.id);
  if (!pool) {
    const made = new ServicePool({
      start: async ({ manifest }) => {
        const plugin = plugins.registryFor(source.id).get(manifest.id);
        const grant = plugins.grantOf(source.id, manifest.id);
        if (!plugin || !grant || !manifest.service) throw new Error(`${manifest.name} is off`);
        return startServiceFrame({
          ...(await pluginFiles(source, plugin)),
          platform: {
            host: frameHost,
            sign: signFrame,
            theme: frameTheme,
            attachment: () => Promise.resolve(null),
          },
          plugin: { id: plugin.id, name: plugin.manifest.name },
          grant,
          entry: manifest.service,
          settings: () => pluginValues(source, plugin),
        });
      },
      mount: (url, plugin) => mountServiceFrame(document, url, plugin.manifest.id),
    });
    plugins.subscribe(() => {
      made.keepOnly(
        new Set(
          plugins
            .registryFor(source.id)
            .on()
            .map((p) => p.id),
        ),
      );
    });
    pools.set(source.id, made);
    pool = made;
  }
  return pool;
}

/** Today and now in the notebook's time zone, as a plugin is told them. */
const clockOf = (source: GitSource) => pluginClock(timeZoneOf(source.workspace.settings()));

/** What the note editor asks: the suggesters and code blocks of the notebook's plugins that are on. */
export function editorPluginServices(source: GitSource): PluginEditorServices {
  const drawing = () => codeBlockPlugins(plugins.registryFor(source.id).on());
  return {
    codeBlocks: () => [...drawing().values()].map(({ block }) => block),
    // PEN-389: the plugin that draws the language answers with its picture, checked.
    renderCodeBlock: async (language, text, theme) => {
      const found = drawing().get(language);
      if (!found) return { error: 'Its plugin is off' };
      const answer = await servicePool(source).request(
        found.plugin,
        'codeblock:render',
        {
          language,
          source: text,
          colours: theme.colours,
          dark: theme.dark,
          settings: pluginValues(source, found.plugin),
        } satisfies CodeBlockRequest,
        CODE_BLOCK_TIMEOUT_MS,
      );
      return checkCodeBlockAnswer(answer) ?? { error: 'Its plugin gave no picture' };
    },
    suggesters: () => {
      const on = plugins.registryFor(source.id).on();
      return serviceSuggesters(on, {
        request: (plugin, name, data) => servicePool(source).request(plugin, name, data),
        asked: (plugin) => ({
          ...clockOf(source),
          settings: pluginValues(
            source,
            on.find((each) => each.id === plugin.manifest.id)!,
          ),
        }),
      });
    },
    subscribe: plugins.subscribe,
  };
}

/** How long a plugin may take to draw a code block (Mermaid's first diagram loads Mermaid). */
const CODE_BLOCK_TIMEOUT_MS = 30_000;

/** One of a note's facts a plugin works out (PEN-389): its key, label and plugin. */
export interface PluginNoteField {
  readonly key: string;
  readonly title: string;
  readonly plugin: RegisteredPlugin;
  readonly id: string;
}

/** The note facts of the notebook's plugins that are on (Token Count's), in the plugins' order. */
export function pluginNoteFields(source: GitSource): PluginNoteField[] {
  return noteFieldPlugins(plugins.registryFor(source.id).on()).map(({ plugin, field, key }) => ({
    key,
    title: field.title,
    plugin,
    id: field.id,
  }));
}

/** Asks a plugin for one of a note's facts from its text; null when it can't say. */
export async function askNoteField(
  source: GitSource,
  field: PluginNoteField,
  text: string,
): Promise<string | null> {
  const answer = await servicePool(source)
    .request(field.plugin, `field:${field.id}`, {
      text,
      ...clockOf(source),
      settings: pluginValues(source, field.plugin),
    })
    .catch(() => null);
  return checkNoteFieldAnswer(answer);
}

/**
 * Runs a plugin's editor action on the note being edited: the snapshot of its scope at the
 * caret, the plugin's answer, checked, applied as one undo step. Says what went wrong in a
 * toast; nothing changes then.
 */
export async function runEditorAction(
  source: GitSource,
  plugin: RegisteredPlugin,
  action: ActionManifest,
  editor: CollabEditor['editor'],
): Promise<void> {
  const problem = await runPluginAction(editor, action.scope, (asked) =>
    servicePool(source).request(plugin, `action:${action.id}`, {
      ...asked,
      ...clockOf(source),
      settings: pluginValues(source, plugin),
    }),
  );
  if (problem !== null) {
    showToast({
      text: `${plugin.manifest.name} couldn’t ${action.title}: ${problem}`,
      tone: 'error',
      testId: 'plugin-action-error',
    });
    return;
  }
  if (!editor.isDestroyed) editor.view.focus();
}

/**
 * Asks a plugin's service frame something by name (Templates, PEN-363: `template:fill` and
 * `template:folder`), with the clock and its settings, as the editor's requests are told them.
 */
export function askPluginService(
  source: GitSource,
  plugin: RegisteredPlugin,
  name: string,
  data: Readonly<Record<string, unknown>>,
  timeoutMs?: number,
): Promise<unknown> {
  return servicePool(source).request(
    plugin,
    name,
    { ...data, ...clockOf(source), settings: pluginValues(source, plugin) },
    timeoutMs,
  );
}
