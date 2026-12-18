/**
 * Saved workspaces (PEN-374): the main window's panes and tabs, and whether the sidebar is a rail,
 * kept under a name to come back to in a step. Kept on this device (`penmoss.workspaces`), as the
 * tabs are (A1496): a layout depends on the screen. Read as data from an older or newer Penmoss,
 * or a damaged one: anything off is left out.
 */
import { isRecord } from '@penmoss/core/guards';
import { useSyncExternalStore } from 'react';
import { devicePref } from '../shell/device-pref';
import { groupCount, type LayoutState } from './layout';
import { layoutValue, readLayoutValue } from './persist';

export const WORKSPACES_KEY = 'penmoss.workspaces';
/** How many workspaces this device keeps. */
export const MAX_WORKSPACES = 30;
/** How long a workspace's name may be. */
export const MAX_NAME = 60;

export interface Workspace {
  readonly name: string;
  /** When it was saved (ms). */
  readonly savedAt: number;
  /** The panes as saved (persist.ts's version 2, without closed tabs). */
  readonly layout: Record<string, unknown>;
  /** The sidebar as an icon rail when it was saved. */
  readonly rail: boolean;
}

/** A workspace's name as kept: one line, trimmed, not too long. */
export const cleanName = (name: string): string =>
  name.replace(/\s+/g, ' ').trim().slice(0, MAX_NAME);

/** Two names are one name whatever their case. */
export const sameName = (a: string, b: string): boolean =>
  cleanName(a).toLocaleLowerCase() === cleanName(b).toLocaleLowerCase();

function readList(stored: string | null): readonly Workspace[] {
  if (stored === null) return [];
  let value: unknown;
  try {
    value = JSON.parse(stored);
  } catch {
    return [];
  }
  if (!Array.isArray(value)) return [];
  const out: Workspace[] = [];
  for (const item of value.slice(0, MAX_WORKSPACES)) {
    if (!isRecord(item) || typeof item['name'] !== 'string' || !isRecord(item['layout'])) continue;
    const name = cleanName(item['name']);
    if (!name || out.some((each) => sameName(each.name, name))) continue;
    if (!readLayoutValue(item['layout'])) continue;
    const savedAt =
      typeof item['savedAt'] === 'number' && Number.isFinite(item['savedAt']) ? item['savedAt'] : 0;
    out.push({ name, savedAt, layout: item['layout'], rail: item['rail'] === true });
  }
  return out;
}

export const workspacesPref = devicePref<readonly Workspace[]>(WORKSPACES_KEY, {
  parse: readList,
  serialise: (list) => (list.length === 0 ? null : JSON.stringify(list)),
  crossWindow: true,
});

/** The workspaces kept on this device, live (another window may save one). */
export function useWorkspaces(): readonly Workspace[] {
  return useSyncExternalStore(workspacesPref.subscribe, workspacesPref.read, workspacesPref.read);
}

/** The list with `layout` saved as `name`: in place of one of that name, else first. */
export function withSaved(
  list: readonly Workspace[],
  name: string,
  layout: LayoutState,
  rail: boolean,
  now: number = Date.now(),
): readonly Workspace[] {
  const clean = cleanName(name);
  if (!clean) return list;
  const saved: Workspace = {
    name: clean,
    savedAt: now,
    layout: layoutValue(layout, { withClosed: false }),
    rail,
  };
  const at = list.findIndex((each) => sameName(each.name, clean));
  if (at >= 0) return list.map((each, index) => (index === at ? saved : each));
  return [saved, ...list].slice(0, MAX_WORKSPACES);
}

/** The list with `from` called `to`; unchanged if `to` is empty or another's name. */
export function withRenamed(
  list: readonly Workspace[],
  from: string,
  to: string,
): readonly Workspace[] {
  const clean = cleanName(to);
  if (!clean || list.some((each) => sameName(each.name, clean) && !sameName(each.name, from))) {
    return list;
  }
  return list.map((each) => (sameName(each.name, from) ? { ...each, name: clean } : each));
}

export function withoutWorkspace(list: readonly Workspace[], name: string): readonly Workspace[] {
  return list.filter((each) => !sameName(each.name, name));
}

/** A workspace's panes, read again (null if they can't be). */
export function layoutOf(workspace: Workspace): LayoutState | null {
  return readLayoutValue(workspace.layout);
}

/** How many panes and tabs a workspace holds, for its row. */
export function workspaceShape(workspace: Workspace): { panes: number; tabs: number } {
  const layout = layoutOf(workspace);
  if (!layout) return { panes: 0, tabs: 0 };
  const tabs = Object.values(layout.groups).reduce((sum, group) => sum + group.tabs.length, 0);
  return { panes: groupCount(layout), tabs };
}
