/**
 * What a page may reach (PEN-297 T7): the notebook data and the sites its page.json asks for,
 * allowed or not on each device, page by page (P4). A page asks in page.json:
 *
 *   { "permissions": ["bases", "notes", "tags"], "network": ["api.open-meteo.com"] }
 *
 * The first time it asks, and whenever it asks for more than it was answered, the app asks you
 * (Allow, Don't Allow); Page Permissions… shows and changes the answer. A page's frame gets only
 * what it asks and was allowed: its data calls answer, and its CSP lets those sites through.
 */
import { validNetworkHost } from '@penmoss/plugin-runner/hosts';
import { readItemText } from '@penmoss/model/item';
import type * as Y from '@y/y';

/** The notebook data and actions a page can ask for. */
const PAGE_PERMISSIONS = ['bases', 'notes', 'tags', 'chat'] as const;
export type PagePermission = (typeof PAGE_PERMISSIONS)[number];

/** Each permission as the prompt and Page Permissions… say it. */
export const PAGE_PERMISSION_LABELS: Readonly<Record<PagePermission, string>> = {
  bases: 'Read Your Bases',
  notes: 'Search and Read Your Notes',
  tags: 'See Your Tags',
  chat: 'Send Messages to Page Chat',
};

/** At most this many sites in one page's page.json. */
const MAX_PAGE_HOSTS = 16;

/** What a page asks for. */
export interface PageAsks {
  readonly permissions: readonly PagePermission[];
  readonly network: readonly string[];
}

/** A device's answer for one page: what was allowed, and what was refused. */
export interface PageGrant {
  readonly permissions: readonly PagePermission[];
  readonly network: readonly string[];
  readonly refused: PageAsks;
}

/** One notebook's pages' answers on this device, by page id. */
export type PageGrants = Readonly<Record<string, PageGrant>>;

export const NO_ASKS: PageAsks = { permissions: [], network: [] };

/** What page.json asks for, read from the page's own text; what it can't ask is left out. */
export function pageAsksOf(json: string | null): PageAsks {
  if (!json) return NO_ASKS;
  let parsed: unknown;
  try {
    parsed = JSON.parse(json);
  } catch {
    return NO_ASKS;
  }
  if (!parsed || typeof parsed !== 'object') return NO_ASKS;
  const { permissions, network } = parsed as { permissions?: unknown; network?: unknown };
  const asked = new Set(Array.isArray(permissions) ? permissions : []);
  const hosts = Array.isArray(network)
    ? [
        ...new Set(
          network.filter(
            (host): host is string => typeof host === 'string' && validNetworkHost(host),
          ),
        ),
      ].slice(0, MAX_PAGE_HOSTS)
    : [];
  return { permissions: PAGE_PERMISSIONS.filter((p) => asked.has(p)), network: hosts };
}

/** What a page's item asks for now. */
export function pageAsks(doc: Y.Doc): PageAsks {
  return pageAsksOf(readItemText(doc, 'page.json'));
}

/** What the page asks that it was never answered: the prompt's list, or null when nothing. */
export function unanswered(asks: PageAsks, grant: PageGrant | undefined): PageAsks | null {
  const answered = (list: readonly string[], refused: readonly string[], item: string) =>
    list.includes(item) || refused.includes(item);
  const permissions = asks.permissions.filter(
    (p) => !answered(grant?.permissions ?? [], grant?.refused.permissions ?? [], p),
  );
  const network = asks.network.filter(
    (h) => !answered(grant?.network ?? [], grant?.refused.network ?? [], h),
  );
  return permissions.length + network.length > 0 ? { permissions, network } : null;
}

/** What the page's frame gets: what it asks and was allowed. */
export function allowedOf(asks: PageAsks, grant: PageGrant | undefined): PageAsks {
  return {
    permissions: asks.permissions.filter((p) => grant?.permissions.includes(p)),
    network: asks.network.filter((h) => grant?.network.includes(h)),
  };
}

/** The answer after the prompt: `allow` gives everything it listed, else refuses it. */
export function answer(grant: PageGrant | undefined, asked: PageAsks, allow: boolean): PageGrant {
  const was = grant ?? { permissions: [], network: [], refused: NO_ASKS };
  const add = <T extends string>(list: readonly T[], more: readonly T[]) => [
    ...new Set([...list, ...more]),
  ];
  const drop = <T extends string>(list: readonly T[], less: readonly T[]) =>
    list.filter((each) => !less.includes(each));
  return allow
    ? {
        permissions: add(was.permissions, asked.permissions),
        network: add(was.network, asked.network),
        refused: {
          permissions: drop(was.refused.permissions, asked.permissions),
          network: drop(was.refused.network, asked.network),
        },
      }
    : {
        permissions: drop(was.permissions, asked.permissions),
        network: drop(was.network, asked.network),
        refused: {
          permissions: add(was.refused.permissions, asked.permissions),
          network: add(was.refused.network, asked.network),
        },
      };
}

/** Page Permissions…' answer: each thing the page asks, on or off. */
function setAllowed(asks: PageAsks, allowed: PageAsks): PageGrant {
  return {
    permissions: asks.permissions.filter((p) => allowed.permissions.includes(p)),
    network: asks.network.filter((h) => allowed.network.includes(h)),
    refused: {
      permissions: asks.permissions.filter((p) => !allowed.permissions.includes(p)),
      network: asks.network.filter((h) => !allowed.network.includes(h)),
    },
  };
}

/** Grants as stored (this device's JSON), anything malformed left out. */
export function parsePageGrants(stored: string | null): PageGrants {
  if (!stored) return {};
  let json: unknown;
  try {
    json = JSON.parse(stored);
  } catch {
    return {};
  }
  if (!json || typeof json !== 'object' || Array.isArray(json)) return {};
  const out: Record<string, PageGrant> = {};
  const strings = (value: unknown) =>
    Array.isArray(value) ? value.filter((each): each is string => typeof each === 'string') : [];
  const perms = (value: unknown) => PAGE_PERMISSIONS.filter((p) => strings(value).includes(p));
  for (const [id, raw] of Object.entries(json as Record<string, unknown>)) {
    if (!raw || typeof raw !== 'object') continue;
    const entry = raw as Record<string, unknown>;
    const refused = (entry['refused'] ?? {}) as Record<string, unknown>;
    out[id] = {
      permissions: perms(entry['permissions']),
      network: strings(entry['network']).filter(validNetworkHost),
      refused: {
        permissions: perms(refused['permissions']),
        network: strings(refused['network']).filter(validNetworkHost),
      },
    };
  }
  return out;
}

/** One thing a page asks, as the prompt and Page Permissions… list it. */
export interface PageAccessItem {
  /** The permission, or `host:<name>` for a site. */
  readonly id: string;
  readonly label: string;
  /** A site the page named (its words, not Penmoss's). */
  readonly host: boolean;
  /** Allowed now. */
  readonly on: boolean;
}

/** What `asks` lists, each with whether `grant` allows it. */
export function pageAccessItems(asks: PageAsks, grant?: PageGrant): PageAccessItem[] {
  return [
    ...asks.permissions.map((permission) => ({
      id: permission,
      label: PAGE_PERMISSION_LABELS[permission],
      host: false,
      on: grant?.permissions.includes(permission) ?? false,
    })),
    ...asks.network.map((host) => ({
      id: `host:${host}`,
      label: `Reach ${host}`,
      host: true,
      on: grant?.network.includes(host) ?? false,
    })),
  ];
}

/** Page Permissions…' answer from the ids left on. */
export function grantOfItems(asks: PageAsks, on: readonly string[]): PageGrant {
  return setAllowed(asks, {
    permissions: asks.permissions.filter((p) => on.includes(p)),
    network: asks.network.filter((h) => on.includes(`host:${h}`)),
  });
}
