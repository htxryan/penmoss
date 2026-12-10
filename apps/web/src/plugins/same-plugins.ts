/**
 * Same Plugins in Every Notebook (PEN-338): this Mac's choice, off until turned on in Settings →
 * Plugins. While on, every other notebook takes the primary notebook's plugins: its on and off
 * states here, and each plugin folder it holds, copied into theirs a moment after it changes.
 * One way, and nothing is removed from another notebook (`foldersToCopy`).
 */
import { foldersToCopy, SAME_PLUGINS_KEY } from '@penmoss/plugins';
import { useEffect, useSyncExternalStore } from 'react';
import { deviceStorage } from '../shell/device-pref';
import type { OpenSourcesState, Source } from '../sources/registry';
import { plugins } from './service';

const listeners = new Set<() => void>();
let same: boolean | null = null;

function readChoice(): boolean {
  if (same !== null) return same;
  try {
    same = deviceStorage()?.getItem(SAME_PLUGINS_KEY) === 'true';
  } catch {
    same = false;
  }
  return same;
}

export function setSamePlugins(on: boolean): void {
  same = on;
  try {
    if (on) deviceStorage()?.setItem(SAME_PLUGINS_KEY, 'true');
    else deviceStorage()?.removeItem(SAME_PLUGINS_KEY);
  } catch {
    // Private mode: the choice lasts this session only.
  }
  for (const listener of listeners) listener();
}

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

export function useSamePluginsChoice(): boolean {
  return useSyncExternalStore(subscribe, readChoice, readChoice);
}

/** Folders being copied now, `<notebook>/<folder>`, so a second pass doesn't copy them again. */
const copying = new Set<string>();

/**
 * Makes `to` hold `from`'s plugins: its states here, then each folder it lacks or holds otherwise,
 * written by the window that runs `to`'s engine. Answers the folders it copied.
 */
export async function copyPlugins(from: Source, to: Source): Promise<string[]> {
  plugins.copyStates(from.id, to.id);
  if (!to.hostsEngine) return [];
  const copied: string[] = [];
  for (const folder of foldersToCopy(plugins.sourcesOf(from.id), plugins.sourcesOf(to.id))) {
    const key = `${to.id}/${folder}`;
    if (copying.has(key)) continue;
    copying.add(key);
    try {
      await to.setPluginFolder(folder, await from.pluginBundle(folder));
      copied.push(folder);
    } catch {
      // Not synced yet, or offline: the next change tries again.
    } finally {
      copying.delete(key);
    }
  }
  return copied;
}

/** Copies the primary's plugins to the others while the choice is on. */
export function useSamePlugins(state: OpenSourcesState): void {
  const on = useSamePluginsChoice();
  useEffect(() => {
    if (!on || state.all.length < 2) return;
    const primary = state.journal;
    const others = state.all.filter((source) => source.id !== primary.id);
    let timer: ReturnType<typeof setTimeout> | null = null;
    const push = () => {
      timer = null;
      for (const other of others) void copyPlugins(primary, other);
    };
    const schedule = () => {
      timer ??= setTimeout(push, 300);
    };
    push();
    const off = plugins.subscribe(schedule);
    return () => {
      if (timer !== null) clearTimeout(timer);
      off();
    };
  }, [on, state]);
}
