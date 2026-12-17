/**
 * Plugin API 2 on any platform (PEN-367, PEN-371): each plugin's service frame, started when
 * first needed (`ServicePool`), what the app asks it and how its answers are checked, its
 * settings, and the icons a plugin's decorations put on notes, folders and tags.
 *
 * Nothing here trusts a plugin: every answer is checked for shape and size before the app uses
 * it, and a wrong one is dropped, never half-used.
 */
import type {
  ActionManifest,
  DecorationTarget,
  Manifest,
  SettingManifest,
  SuggesterManifest,
} from './manifest';
import { DECORATION_TARGETS } from './manifest';
import type { StartedService } from './frame/service';

// ---------------------------------------------------------------------------
// Settings (kept per device, never in the notebook: A1810).

/** Each setting of a plugin on this device, by id: what was chosen, else its default. */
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

/** Every plugin's settings on this device, as the apps keep them: plugin id → setting id → value. */
export type PluginSettings = Readonly<Record<string, Readonly<Record<string, unknown>>>>;

/** Reads the apps' stored JSON; anything unreadable is no settings. */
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

// ---------------------------------------------------------------------------
// Suggesters.

/** One option a suggester offers: its words, and the markdown it puts in the note. */
export interface PluginSuggestion {
  readonly title: string;
  readonly detail?: string;
  readonly insert: string;
}

/** The most options one suggester shows. */
export const MAX_SUGGESTIONS = 12;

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
// Decorations (icons on notes, folders and tags), kept in the notebook.

/** The synced workspace setting that holds every plugin's decorations. */
export const DECORATIONS_SETTING = 'plugins.decorations';

/** One icon: one of the app's Lucide icons, by name, in one of the badge colours. */
export interface Decoration {
  readonly icon: string;
  readonly colour?: string;
}

/** `note:<id>`, `folder:<id>` or `tag:<name>`. */
export type DecorationKey = `${DecorationTarget}:${string}`;

/** Plugin id → target → icon. */
export type Decorations = Readonly<Record<string, Readonly<Record<string, Decoration>>>>;

/** At most this many decorated targets per plugin, so the setting stays small. */
export const MAX_DECORATIONS = 2_000;

const ICON_NAME = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const COLOUR_NAME = /^[a-z]+$/;
const TARGET = /^(note|folder|tag):[^\s]{1,200}$/;

export const decorationKey = (target: DecorationTarget, id: string): DecorationKey =>
  `${target}:${id}`;

/** Why `value` can't be stored as the decorations setting, or null when it can. */
export function decorationsProblem(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  if (typeof value !== 'object' || Array.isArray(value))
    return `${DECORATIONS_SETTING} must be an object`;
  for (const [plugin, entries] of Object.entries(value as Record<string, unknown>)) {
    if (!/^[a-z0-9]+(?:[.-][a-z0-9]+)+$/.test(plugin))
      return `${DECORATIONS_SETTING} has a key that isn’t a plugin id`;
    if (!entries || typeof entries !== 'object' || Array.isArray(entries))
      return `${DECORATIONS_SETTING}.${plugin} must be an object`;
    const keys = Object.keys(entries);
    if (keys.length > MAX_DECORATIONS)
      return `${DECORATIONS_SETTING}.${plugin} holds more than ${MAX_DECORATIONS}`;
    for (const key of keys) {
      if (!TARGET.test(key)) return `${DECORATIONS_SETTING}.${plugin} has a wrong target ${key}`;
      const each = (entries as Record<string, unknown>)[key] as Record<string, unknown> | null;
      if (!each || typeof each !== 'object') return `${key} must be an object`;
      if (typeof each['icon'] !== 'string' || !ICON_NAME.test(each['icon']))
        return `${key}.icon must be an icon name`;
      if (
        each['colour'] !== undefined &&
        (typeof each['colour'] !== 'string' || !COLOUR_NAME.test(each['colour']))
      )
        return `${key}.colour must be a colour name`;
    }
  }
  return null;
}

/** The stored decorations, or none while unset or unreadable. */
export function decorationsOf(settings: Readonly<Record<string, unknown>>): Decorations {
  const value = settings[DECORATIONS_SETTING];
  return value && decorationsProblem(value) === null ? (value as Decorations) : {};
}

/** The decorations with one target's icon set, or removed when `decoration` is null. */
export function withDecoration(
  all: Decorations,
  pluginId: string,
  key: DecorationKey,
  decoration: Decoration | null,
): Decorations {
  const mine: Record<string, Decoration> = { ...(all[pluginId] ?? {}) };
  if (decoration) mine[key] = { icon: decoration.icon, ...(decoration.colour ? { colour: decoration.colour } : {}) };
  else delete mine[key];
  const out: Record<string, Readonly<Record<string, Decoration>>> = { ...all };
  if (Object.keys(mine).length > 0) out[pluginId] = mine;
  else delete out[pluginId];
  return out;
}

/**
 * A target's icon as the app draws it: from the first plugin that is on and decorates that kind
 * of target, in the order given (shipped first). Null when none.
 */
export function decorationFor(
  all: Decorations,
  on: readonly Pick<Manifest, 'id' | 'decorations'>[],
  target: DecorationTarget,
  id: string,
): Decoration | null {
  const key = decorationKey(target, id);
  for (const manifest of on) {
    if (!manifest.decorations?.icons.on.includes(target)) continue;
    const found = all[manifest.id]?.[key];
    if (found) return found;
  }
  return null;
}

/** The plugins that are on and decorate `target`, first first: who Set Icon… writes for. */
export function decoratorsOf<T extends Pick<Manifest, 'id' | 'decorations'>>(
  on: readonly T[],
  target: DecorationTarget,
): T[] {
  return on.filter((manifest) => manifest.decorations?.icons.on.includes(target));
}

export { DECORATION_TARGETS };
