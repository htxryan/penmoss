/**
 * Which plugins are turned on, and what each was allowed, on this device for one notebook (P4):
 * never synced, so a notebook someone shares can't arrive with code switched on or the network
 * allowed. Kept by each client (the web app's `localStorage`, Android's preferences) as this JSON.
 */
import type { Manifest, Permission } from './manifest';

/** What a person allowed when turning a plugin on. */
export interface PluginGrant {
  readonly on: boolean;
  readonly permissions: readonly Permission[];
  readonly network: readonly string[];
}

/** One notebook's plugins on this device, by plugin id. */
export type PluginStates = Readonly<Record<string, PluginGrant>>;

/**
 * What a plugin is here: on; off; or paused, turned on but now asking for more than it was
 * allowed (an update, an edit), until allowed again.
 */
export type PluginStatus = 'on' | 'off' | 'paused';

/** What the manifest asks that the grant doesn't give (empty when nothing). */
export function missingGrants(
  manifest: Pick<Manifest, 'permissions' | 'network'>,
  grant: Pick<PluginGrant, 'permissions' | 'network'>,
): { permissions: Permission[]; network: string[] } {
  return {
    permissions: manifest.permissions.filter((p) => !grant.permissions.includes(p)),
    network: manifest.network.filter((h) => !grant.network.includes(h)),
  };
}

/**
 * A plugin's status: every plugin is off until turned on (Ryan's answer, 18 Dec 2026: "all built
 * in plugins should be off by default"); one shipped with the app, once on, has what it asks; one
 * from the notebook is paused when it asks for more than it was given.
 */
export function pluginStatus(
  manifest: Pick<Manifest, 'id' | 'permissions' | 'network'>,
  shipped: boolean,
  states: PluginStates,
): PluginStatus {
  const grant = states[manifest.id];
  if (!grant) return 'off';
  if (!grant.on) return 'off';
  if (shipped) return 'on';
  const missing = missingGrants(manifest, grant);
  return missing.permissions.length + missing.network.length > 0 ? 'paused' : 'on';
}

/**
 * What a plugin's frames may reach here (PEN-296 T3): what it was given, or, for one shipped
 * with the app, what it asks. Null unless it is on.
 */
export function frameGrant(
  manifest: Pick<Manifest, 'id' | 'permissions' | 'network'>,
  shipped: boolean,
  states: PluginStates,
): Pick<PluginGrant, 'permissions' | 'network'> | null {
  if (pluginStatus(manifest, shipped, states) !== 'on') return null;
  const grant = states[manifest.id];
  if (!grant || shipped)
    return { permissions: [...manifest.permissions], network: [...manifest.network] };
  // Only what it still asks: a grant outlives an update that asks for less.
  return {
    permissions: grant.permissions.filter((p) => manifest.permissions.includes(p)),
    network: grant.network.filter((h) => manifest.network.includes(h)),
  };
}

/** The states with a plugin turned on and given everything its manifest asks. */
export function turnOn(
  states: PluginStates,
  manifest: Pick<Manifest, 'id' | 'permissions' | 'network'>,
): PluginStates {
  return {
    ...states,
    [manifest.id]: {
      on: true,
      permissions: [...manifest.permissions],
      network: [...manifest.network],
    },
  };
}

/**
 * The shipped plugins that were on by default before every plugin started off (Pages since
 * PEN-297, Excalidraw since PEN-296): on the first start after that change each device turns them
 * on in the notebooks it already has, so no one's pages or drawings disappear.
 */
const ONCE_ON_BY_DEFAULT: readonly string[] = [
  'app.penmoss.pages',
  'app.penmoss.excalidraw',
  // The app's own features that became plugins (PEN-389): on where a device already had the
  // notebook, as they were. Dad Jokes is turned off again where the person had turned jokes off
  // (`home.dadJokes`, which its switch replaced).
  'app.penmoss.mermaid',
  'app.penmoss.token-count',
  'app.penmoss.line-symbols',
  'app.penmoss.dad-jokes',
  'app.penmoss.hover-previews',
  'app.penmoss.workspaces',
  'app.penmoss.homepage',
  'app.penmoss.footnotes-tab',
  'app.penmoss.note-keys',
];

/**
 * A notebook's states as the first start after plugins began off leaves them: each of
 * [ONCE_ON_BY_DEFAULT] it has no choice for turned on, as it was; one turned off stays off.
 */
export function keepOnceOn(
  states: PluginStates,
  shipped: readonly Pick<Manifest, 'id' | 'permissions' | 'network'>[],
): PluginStates {
  let next = states;
  for (const manifest of shipped) {
    if (ONCE_ON_BY_DEFAULT.includes(manifest.id) && !next[manifest.id])
      next = turnOn(next, manifest);
  }
  return next;
}

/** The states with a plugin turned off (what it was given is forgotten). */
export function turnOff(states: PluginStates, id: string): PluginStates {
  return { ...states, [id]: { on: false, permissions: [], network: [] } };
}

/** The states without a plugin (removed from the notebook). */
export function forget(states: PluginStates, id: string): PluginStates {
  const next = { ...states };
  delete next[id];
  return next;
}

const PERMISSION_WORDS: Readonly<Record<Permission, string>> = {
  bases: 'Read Your Bases',
  notes: 'Read Your Notes',
  tags: 'Read Your Tags',
  'notes:write': 'Change Your Notes',
  comments: 'Read and Add Comments',
  contentFrames: 'Show Content of Its Own',
};

/** What the Turn On dialog lists for a permission or a host, in the app's words. */
export function permissionWords(permission: Permission): string {
  return PERMISSION_WORDS[permission];
}

export function networkWords(host: string): string {
  return `Reach ${host}`;
}

/** Reads stored states, dropping anything malformed. */
export function parseStates(stored: string | null): PluginStates {
  if (!stored) return {};
  let json: unknown;
  try {
    json = JSON.parse(stored);
  } catch {
    return {};
  }
  if (!json || typeof json !== 'object' || Array.isArray(json)) return {};
  const out: Record<string, PluginGrant> = {};
  for (const [id, value] of Object.entries(json as Record<string, unknown>)) {
    if (!value || typeof value !== 'object') continue;
    const v = value as Record<string, unknown>;
    if (typeof v['on'] !== 'boolean') continue;
    const strings = (x: unknown) =>
      Array.isArray(x) ? x.filter((s): s is string => typeof s === 'string') : [];
    out[id] = {
      on: v['on'],
      permissions: strings(v['permissions']) as Permission[],
      network: strings(v['network']),
    };
  }
  return out;
}
