/**
 * Plugin API 2 on any platform (PEN-367, PEN-371): each plugin's service frame, started when
 * first needed (`ServicePool`), what the app asks it and how its answers are checked, its
 * settings, and the icons a plugin's decorations put on notes, folders and tags.
 *
 * Nothing here trusts a plugin: every answer is checked for shape and size before the app uses
 * it, and a wrong one is dropped, never half-used.
 */
import type { PluginFeature } from '@penmoss/core/plugin-features';
import type {
  ActionManifest,
  CodeBlockManifest,
  DecorationTarget,
  NoteFieldManifest,
  Manifest,
  SettingManifest,
  SuggesterManifest,
} from './manifest';
import { todayIn } from '@penmoss/core/periodic';
import { pluginSettingKey } from '@penmoss/core/settings';
import type { StartedService } from './frame/service';

// ---------------------------------------------------------------------------
// Settings (the notebook's own, `plugin.<id>`, so they follow it and sync; A1810 amended).

/** Each setting of a plugin, by id: what was chosen, else its default. */
export function settingValues(
  settings: readonly SettingManifest[],
  stored: Readonly<Record<string, unknown>> | undefined,
): Record<string, string | boolean> {
  const out: Record<string, string | boolean> = {};
  for (const setting of settings) {
    const value = stored?.[setting.id];
    if (setting.type === 'toggle') {
      out[setting.id] = typeof value === 'boolean' ? value : setting.default;
    } else {
      out[setting.id] =
        typeof value === 'string' && setting.options.some((o) => o.id === value)
          ? value
          : setting.default;
    }
  }
  return out;
}

/** Plugins' chosen settings: plugin id → setting id → value. */
export type PluginSettings = Readonly<Record<string, Readonly<Record<string, unknown>>>>;

/** Reads stored JSON of plugins' settings; anything unreadable is no settings. */
export function parsePluginSettings(json: string | null): PluginSettings {
  if (!json) return {};
  try {
    const value = JSON.parse(json) as unknown;
    if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
    const out: Record<string, Record<string, unknown>> = {};
    for (const [id, each] of Object.entries(value as Record<string, unknown>)) {
      if (each && typeof each === 'object' && !Array.isArray(each))
        out[id] = each as Record<string, unknown>;
    }
    return out;
  } catch {
    return {};
  }
}

/**
 * One plugin's chosen values from a notebook's settings (`plugin.<id>`, JSON text; Ryan's answer,
 * 18 Dec 2026: they follow the notebook and sync); anything unreadable is none chosen.
 */
export function notebookPluginValues(
  settings: Readonly<Record<string, unknown>>,
  pluginId: string,
): Readonly<Record<string, unknown>> {
  const text = settings[pluginSettingKey(pluginId)];
  return typeof text === 'string' ? (parsePluginSettings(`{"_":${text}}`)['_'] ?? {}) : {};
}

/**
 * The notebook setting's text with one value chosen: only what differs from the default is kept,
 * and nothing (undefined) when all are defaults.
 */
export function withPluginValue(
  manifest: Pick<Manifest, 'settings'>,
  chosen: Readonly<Record<string, unknown>>,
  settingId: string,
  value: string | boolean,
): string | undefined {
  const next: Record<string, string | boolean> = {};
  const values = settingValues(manifest.settings, { ...chosen, [settingId]: value });
  for (const setting of manifest.settings) {
    if (values[setting.id] !== setting.default) next[setting.id] = values[setting.id]!;
  }
  return Object.keys(next).length > 0 ? JSON.stringify(next) : undefined;
}

// ---------------------------------------------------------------------------
// Suggesters.

/** One option a suggester offers: its words, and the markdown it puts in the note. */
export interface PluginSuggestion {
  readonly title: string;
  readonly detail?: string;
  readonly insert: string;
}

/** The most options one suggester shows. */
const MAX_SUGGESTIONS = 12;

/** A suggester's answer, checked: at most twelve options of short text; null when wrong. */
export function checkSuggestions(answer: unknown): PluginSuggestion[] | null {
  if (!Array.isArray(answer)) return null;
  const out: PluginSuggestion[] = [];
  for (const each of answer.slice(0, MAX_SUGGESTIONS)) {
    if (!each || typeof each !== 'object') return null;
    const { title, detail, insert } = each as Record<string, unknown>;
    if (typeof title !== 'string' || !title.trim() || title.length > 120) return null;
    if (typeof insert !== 'string' || insert.length > 2_000) return null;
    if (detail !== undefined && (typeof detail !== 'string' || detail.length > 120)) return null;
    out.push({ title, insert, ...(detail ? { detail } : {}) });
  }
  return out;
}

/** What a suggester is asked: what was typed after its trigger, and the day where you are. */
export interface SuggestRequest {
  readonly query: string;
  /** Today in the notebook's time zone, `2026-12-17`. */
  readonly today: string;
  /** Now there, `14:05`. */
  readonly now: string;
  readonly timeZone: string;
  readonly settings: Readonly<Record<string, string | boolean>>;
}

// ---------------------------------------------------------------------------
// The pool of service frames.

/** A plugin that is on, with what its service needs to start. */
export interface ServicePlugin {
  readonly manifest: Manifest;
}

/** What a platform gives the pool: how to start a plugin's service, and show its frame unseen. */
export interface ServicePlatform {
  start(plugin: ServicePlugin): Promise<StartedService>;
  /** Shows the runner URL in a hidden frame; returns how to take it away. */
  mount(url: string, plugin: ServicePlugin): () => void;
}

/** One service frame per plugin, started when first asked and kept until stopped. */
export class ServicePool {
  private readonly running = new Map<
    string,
    Promise<{ service: StartedService; unmount: () => void }>
  >();

  constructor(private readonly platform: ServicePlatform) {}

  /** Asks plugin `plugin`'s service `name`; starts it first if it isn't running. */
  async request(
    plugin: ServicePlugin,
    name: string,
    data: unknown,
    timeoutMs?: number,
  ): Promise<unknown> {
    const { service } = await this.service(plugin);
    return service.request(name, data, timeoutMs);
  }

  /** Whether the plugin's service has been started (tests, diagnostics). */
  has(pluginId: string): boolean {
    return this.running.has(pluginId);
  }

  /** Stops the plugin's service (turned off, updated). */
  stop(pluginId: string): void {
    const running = this.running.get(pluginId);
    if (!running) return;
    this.running.delete(pluginId);
    void running.then(
      ({ service, unmount }) => {
        service.dispose();
        unmount();
      },
      () => undefined,
    );
  }

  /** Stops every service but those of `keep` (the plugins still on). */
  keepOnly(keep: ReadonlySet<string>): void {
    for (const id of [...this.running.keys()]) if (!keep.has(id)) this.stop(id);
  }

  stopAll(): void {
    for (const id of [...this.running.keys()]) this.stop(id);
  }

  private service(plugin: ServicePlugin) {
    const id = plugin.manifest.id;
    let running = this.running.get(id);
    if (!running) {
      running = this.platform.start(plugin).then((service) => {
        if (!service.url) throw new Error('Plugins can’t run here.');
        return { service, unmount: this.platform.mount(service.url, plugin) };
      });
      this.running.set(id, running);
      // A failed start is forgotten, so the next request tries again.
      running.catch(() => {
        if (this.running.get(id) === running) this.running.delete(id);
      });
    }
    return running;
  }
}

/** The suggesters and actions of the plugins on now, each with its plugin. */
export function editorContributions(plugins: readonly ServicePlugin[]): {
  readonly suggesters: { readonly plugin: ServicePlugin; readonly suggester: SuggesterManifest }[];
  readonly actions: { readonly plugin: ServicePlugin; readonly action: ActionManifest }[];
} {
  return {
    suggesters: plugins.flatMap((plugin) =>
      plugin.manifest.service
        ? plugin.manifest.suggesters.map((suggester) => ({ plugin, suggester }))
        : [],
    ),
    actions: plugins.flatMap((plugin) =>
      plugin.manifest.service ? plugin.manifest.actions.map((action) => ({ plugin, action })) : [],
    ),
  };
}

/** An action's command id in the app's registry: `plugin.<plugin id>.<action id>`. */
export const actionCommandId = (pluginId: string, actionId: string) =>
  `plugin.${pluginId}.${actionId}`;

// ---------------------------------------------------------------------------
// Icons on notes, folders and tags (PEN-371): the notebook keeps them (`@penmoss/core/item-icons`);
// a plugin that is on and declares `decorations.icons` lets the app show and set them.

/** What the plugins that are on let a person give an icon to: none while no such plugin is on. */
export function iconTargets(
  on: readonly { readonly manifest: Pick<Manifest, 'decorations'> }[],
): ReadonlySet<DecorationTarget> {
  const targets = new Set<DecorationTarget>();
  for (const plugin of on)
    for (const target of plugin.manifest.decorations?.icons.on ?? []) targets.add(target);
  return targets;
}

// ---------------------------------------------------------------------------
// PEN-389: the app's features a plugin turns on, the code blocks it draws and the note facts it
// works out.

/** The app's features the plugins that are on turn on: none while no such plugin is on. */
export function featuresOn(
  on: readonly { readonly manifest: Pick<Manifest, 'features'> }[],
): ReadonlySet<PluginFeature> {
  const features = new Set<PluginFeature>();
  for (const plugin of on) for (const feature of plugin.manifest.features) features.add(feature);
  return features;
}

/** The code blocks the plugins on draw, by language: the first plugin to claim one wins. */
export function codeBlockPlugins<Plugin extends ServicePlugin>(
  on: readonly Plugin[],
): ReadonlyMap<string, { readonly plugin: Plugin; readonly block: CodeBlockManifest }> {
  const out = new Map<string, { plugin: Plugin; block: CodeBlockManifest }>();
  for (const plugin of on) {
    if (!plugin.manifest.service) continue;
    for (const block of plugin.manifest.codeBlocks)
      if (!out.has(block.language)) out.set(block.language, { plugin, block });
  }
  return out;
}

/** What a code block's plugin is asked to draw (`codeblock:render`). */
export interface CodeBlockRequest {
  readonly language: string;
  readonly source: string;
  /** The theme's colours by token name (`bg`, `fg`, `accent`…), so the picture matches. */
  readonly colours: Readonly<Record<string, string>>;
  readonly dark: boolean;
  readonly settings: Readonly<Record<string, string | boolean>>;
}

/** The most a code block's picture may weigh. */
export const MAX_CODE_BLOCK_SVG = 2_000_000;

/**
 * A code block's answer, checked: `{ svg }`, an SVG document under 2 MB, or `{ error }`, a line
 * that says what's wrong with the block's text. Anything else is null, so nothing is drawn.
 */
export function checkCodeBlockAnswer(
  answer: unknown,
): { readonly svg: string } | { readonly error: string } | null {
  if (!answer || typeof answer !== 'object') return null;
  const { svg, error } = answer as Record<string, unknown>;
  if (typeof error === 'string' && error.trim()) return { error: error.trim().slice(0, 300) };
  if (typeof svg !== 'string' || svg.length > MAX_CODE_BLOCK_SVG) return null;
  if (!/^\s*(?:<\?xml[^>]*>\s*)?<svg[\s>]/i.test(svg)) return null;
  return { svg };
}

/** The note facts the plugins on work out, each with its plugin, in the plugins' order. */
export function noteFieldPlugins<Plugin extends ServicePlugin>(
  on: readonly Plugin[],
): { readonly plugin: Plugin; readonly field: NoteFieldManifest; readonly key: string }[] {
  return on.flatMap((plugin) =>
    plugin.manifest.service
      ? plugin.manifest.noteFields.map((field) => ({
          plugin,
          field,
          key: noteFieldKey(plugin.manifest.id, field.id),
        }))
      : [],
  );
}

/** A plugin's note fact as the note's fields name it, `plugin:app.penmoss.token-count/tokens`. */
export const noteFieldKey = (pluginId: string, fieldId: string) =>
  `plugin:${pluginId}/${fieldId}`;

/** A note fact's answer, checked: `{ text }` of one short line, or null. */
export function checkNoteFieldAnswer(answer: unknown): string | null {
  if (!answer || typeof answer !== 'object') return null;
  const { text } = answer as Record<string, unknown>;
  if (typeof text !== 'string') return null;
  const line = text.trim();
  return line && line.length <= 60 && !/[\n\r]/.test(line) ? line : null;
}

// ---------------------------------------------------------------------------
// What every request tells a plugin, and the editor's suggesters.

/** Today and now in the notebook's time zone, as every request tells a plugin. */
export function pluginClock(
  timeZone: string,
  now: Date = new Date(),
): { readonly today: string; readonly now: string; readonly timeZone: string } {
  const time = new Intl.DateTimeFormat('en-GB', {
    timeZone,
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).format(now);
  return { today: todayIn(timeZone, now).toString(), now: time, timeZone };
}

/** A suggester as the note's editor takes it (`@penmoss/editor`'s `EditorSuggester`). */
export interface ServiceSuggester {
  readonly key: string;
  readonly title: string;
  readonly trigger: string;
  suggest(query: string): Promise<readonly PluginSuggestion[]>;
}

/**
 * The suggesters of the plugins on now, each asking its plugin's service frame with what was
 * typed and what the app tells every request (`asked`); a wrong answer rejects, so the editor's
 * list shows nothing from it.
 */
export function serviceSuggesters<Plugin extends ServicePlugin>(
  on: readonly Plugin[],
  ask: {
    request(plugin: Plugin, name: string, data: unknown): Promise<unknown>;
    asked(plugin: Plugin): Omit<SuggestRequest, 'query'>;
  },
): ServiceSuggester[] {
  return editorContributions(on).suggesters.map(({ plugin, suggester }) => ({
    key: `${plugin.manifest.id}/${suggester.id}`,
    title: suggester.title,
    trigger: suggester.trigger,
    async suggest(query: string) {
      const request: SuggestRequest = { ...ask.asked(plugin as Plugin), query };
      const answer = await ask.request(plugin as Plugin, `suggest:${suggester.id}`, request);
      const checked = checkSuggestions(answer);
      if (!checked)
        throw new Error(`${plugin.manifest.name} answered in a shape Penmoss can’t use`);
      return checked;
    },
  }));
}
