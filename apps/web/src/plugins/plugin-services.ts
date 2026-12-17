/**
 * Plugin API 2 in the web app and the Mac app (PEN-367, PEN-364, PEN-361): each notebook's
 * plugins' service frames, their settings on this device, what the editor's suggesters ask them,
 * and running an editor action on the note being edited.
 */
import type { CollabEditor, EditorSuggester, PluginEditorServices } from '@penmoss/editor';
import { actionSnapshot, applyActionAnswer, asOwnUndoStep, listItemPos } from '@penmoss/editor';
import { todayIn } from '@penmoss/core/periodic';
import { timeZoneOf } from '@penmoss/core/settings';
import {
  checkSuggestions,
  editorContributions,
  parsePluginSettings,
  ServicePool,
  settingValues,
  type ActionManifest,
  type PluginSettings,
  type RegisteredPlugin,
  type SuggestRequest,
} from '@penmoss/plugins';
import { FRAME_ALLOW, FRAME_SANDBOX, startServiceFrame } from '@penmoss/plugins/frame';
import type { GitSource } from '../sources/git-source';
import { deviceStorage } from '../shell/device-pref';
import { showToast } from '../toasts/toasts';
import { frameHost, frameTheme, signFrame } from './frame/frames';
import { pluginFiles } from './frame/bundle';
import { plugins } from './service';

// ---------------------------------------------------------------------------
// Settings on this device (A1810: never in the notebook).

const SETTINGS_KEY = 'penmoss.pluginSettings';

class PluginSettingsStore {
  private cached: PluginSettings | null = null;
  private readonly listeners = new Set<() => void>();

  constructor() {
    if (typeof window !== 'undefined') {
      window.addEventListener('storage', (event) => {
        if (event.key === null || event.key === SETTINGS_KEY) this.changed();
      });
    }
  }

  all = (): PluginSettings => {
    if (this.cached) return this.cached;
    let text: string | null;
    try {
      text = deviceStorage()?.getItem(SETTINGS_KEY) ?? null;
    } catch {
      text = null;
    }
    this.cached = parsePluginSettings(text);
    return this.cached;
  };

  /** The plugin's settings, each with its value here or its default. */
  valuesOf(plugin: RegisteredPlugin): Record<string, string | boolean> {
    return settingValues(plugin.manifest.settings, this.all()[plugin.id]);
  }

  set(pluginId: string, settingId: string, value: string | boolean): void {
    const all = this.all();
    const next = { ...all, [pluginId]: { ...(all[pluginId] ?? {}), [settingId]: value } };
    try {
      deviceStorage()?.setItem(SETTINGS_KEY, JSON.stringify(next));
      this.cached = null;
    } catch {
      this.cached = next;
    }
    this.changed();
  }

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  private changed(): void {
    this.cached = null;
    for (const listener of this.listeners) listener();
  }
}

export const pluginSettings = new PluginSettingsStore();

// ---------------------------------------------------------------------------
// Service frames, one pool per notebook.

const pools = new Map<string, ServicePool>();

/** Shows a service's runner, unseen: no one reads or focuses it. */
function mountHidden(url: string, pluginId: string): () => void {
  const frame = document.createElement('iframe');
  frame.className = 'plugin-service-frame';
  frame.setAttribute('sandbox', FRAME_SANDBOX);
  frame.setAttribute('allow', FRAME_ALLOW);
  frame.setAttribute('aria-hidden', 'true');
  frame.tabIndex = -1;
  frame.title = 'Plugin service';
  frame.dataset['testid'] = 'plugin-service-frame';
  frame.dataset['plugin'] = pluginId;
  Object.assign(frame.style, {
    position: 'fixed',
    width: '1px',
    height: '1px',
    left: '-10px',
    top: '-10px',
    border: '0',
    opacity: '0',
    pointerEvents: 'none',
  });
  frame.src = url;
  document.body.append(frame);
  return () => frame.remove();
}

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
          settings: () => pluginSettings.valuesOf(plugin),
        });
      },
      mount: (url, plugin) => mountHidden(url, plugin.manifest.id),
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
function when(source: GitSource): { today: string; now: string; timeZone: string } {
  const timeZone = timeZoneOf(source.workspace.settings());
  const now = new Date();
  const clock = new Intl.DateTimeFormat('en-GB', {
    timeZone,
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).format(now);
  return { today: todayIn(timeZone, now).toString(), now: clock, timeZone };
}

/** What the note editor asks: the suggesters of the notebook's plugins that are on. */
export function editorPluginServices(source: GitSource): PluginEditorServices {
  return {
    suggesters(): EditorSuggester[] {
      const on = plugins.registryFor(source.id).on();
      return editorContributions(on).suggesters.map(({ plugin, suggester }) => ({
        key: `${plugin.manifest.id}/${suggester.id}`,
        title: suggester.title,
        trigger: suggester.trigger,
        async suggest(query: string) {
          const registered = on.find((p) => p.id === plugin.manifest.id)!;
          const asked: SuggestRequest = {
            query,
            ...when(source),
            settings: pluginSettings.valuesOf(registered),
          };
          const answer = await servicePool(source).request(
            plugin,
            `suggest:${suggester.id}`,
            asked,
          );
          const checked = checkSuggestions(answer);
          if (!checked) throw new Error(`${plugin.manifest.name} answered with something wrong`);
          return checked;
        },
      }));
    },
    subscribe: plugins.subscribe,
  };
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
  const name = plugin.manifest.name;
  const asked = await actionSnapshot(editor.state, action.scope);
  if (!asked) return;
  let answer: unknown;
  try {
    answer = await servicePool(source).request(plugin, `action:${action.id}`, {
      ...asked,
      ...when(source),
      settings: pluginSettings.valuesOf(plugin),
    });
  } catch (error) {
    showToast({
      text: `${name} couldn’t ${action.title}: ${error instanceof Error ? error.message : String(error)}`,
      tone: 'error',
      testId: 'plugin-action-error',
    });
    return;
  }
  if (editor.isDestroyed) return;
  const result = await applyActionAnswer(editor.state, asked, answer);
  if ('problem' in result) {
    showToast({ text: `${name}: ${result.problem}`, tone: 'error', testId: 'plugin-action-error' });
    return;
  }
  const tr = result.tr;
  if (tr) asOwnUndoStep(editor.view, () => editor.view.dispatch(tr.scrollIntoView()));
  const focus = result.effects.focus;
  if (focus === null) editor.commands.zoomOut();
  else if (focus !== undefined) {
    // The item is found in the note as it is now, after the answer's change.
    const pos = listItemPos(editor.state, focus);
    if (pos !== null) editor.commands.zoomIntoItem(pos);
  }
  editor.view.focus();
}
