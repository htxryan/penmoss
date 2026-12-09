/**
 * Which plug-ins are turned on, and what each was allowed, on this device for one notebook (P4):
 * never synced, so a notebook someone shares can't arrive with code switched on or the network
 * allowed. Kept by each client (the web app's `localStorage`, Android's preferences) as this JSON.
 */
import type { Manifest, Permission } from './manifest';

/** What a person allowed when turning a plug-in on. */
export interface PluginGrant {
  readonly on: boolean;
  readonly permissions: readonly Permission[];
  readonly network: readonly string[];
}

/** One notebook's plug-ins on this device, by plug-in id. */
export type PluginStates = Readonly<Record<string, PluginGrant>>;

/**
 * What a plug-in is here: on; off; or paused, turned on but now asking for more than it was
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
 * A plug-in's status: one shipped with the app is on until turned off, with what it asks; one
 * from the notebook is off until turned on, and paused when it asks for more than it was given.
 */
export function pluginStatus(
  manifest: Pick<Manifest, 'id' | 'permissions' | 'network'>,
  shipped: boolean,
  states: PluginStates,
): PluginStatus {
  const grant = states[manifest.id];
  if (!grant) return shipped ? 'on' : 'off';
  if (!grant.on) return 'off';
  if (shipped) return 'on';
  const missing = missingGrants(manifest, grant);
  return missing.permissions.length + missing.network.length > 0 ? 'paused' : 'on';
}

/**
 * What a plug-in's frames may reach here (PEN-296 T3): what it was given, or, for one shipped
 * with the app and never turned off, what it asks. Null unless it is on.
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

/** The states with a plug-in turned on and given everything its manifest asks. */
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

/** The states with a plug-in turned off (what it was given is forgotten). */
export function turnOff(states: PluginStates, id: string): PluginStates {
  return { ...states, [id]: { on: false, permissions: [], network: [] } };
}

/** The states without a plug-in (removed from the notebook). */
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
