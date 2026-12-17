/**
 * Icons on notes, folders and tags (PEN-371) in the web app and the Mac app. The notebook keeps
 * each one (`@penmoss/core/item-icons`); they show, and Set Icon… offers them, only while a
 * plugin that adds icons is on in that notebook (the Icons plugin). An icon is one of Lucide's
 * (A1568) or a character, drawn where the note, folder or tag is named: the sidebar's tree, Quick
 * Access, Recent Notes, the tags, the tabs.
 */
import {
  iconOf,
  iconSetting,
  ICON_SETTING_PREFIX,
  type IconTarget,
} from '@penmoss/core/item-icons';
import { iconTargets } from '@penmoss/plugins';
import { useSyncExternalStore } from 'react';
import type { Source } from '../sources/registry';
import { useSource } from '../sources/hooks';
import { plugins } from './service';

interface Snapshot {
  /** What a plugin that is on lets have an icon here. */
  readonly targets: ReadonlySet<IconTarget>;
  /** `<target>.<id>` → its icon. */
  readonly icons: ReadonlyMap<string, string>;
}

const NONE: Snapshot = { targets: new Set(), icons: new Map() };

/** One notebook's icons, read again only after its settings or its plugins change. */
class IconStore {
  private snapshot: Snapshot | null = null;
  private readonly listeners = new Set<() => void>();
  private off: (() => void) | null = null;

  constructor(private readonly source: Source) {}

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    if (!this.off) {
      const changed = () => {
        const before = this.snapshot;
        this.snapshot = null;
        const now = this.get();
        if (before && same(before, now)) {
          this.snapshot = before;
          return;
        }
        for (const each of this.listeners) each();
      };
      const offWorkspace = this.source.workspace.subscribe(changed);
      const offPlugins = plugins.subscribe(changed);
      this.off = () => {
        offWorkspace();
        offPlugins();
      };
    }
    return () => {
      this.listeners.delete(listener);
      if (this.listeners.size === 0) {
        this.off?.();
        this.off = null;
        this.snapshot = null;
      }
    };
  };

  get = (): Snapshot => {
    if (this.snapshot) return this.snapshot;
    const targets = iconTargets(plugins.registryFor(this.source.id).on());
    if (targets.size === 0) return (this.snapshot = NONE);
    const settings = this.source.workspace.settings();
    const icons = new Map<string, string>();
    for (const key of Object.keys(settings)) {
      if (!key.startsWith(ICON_SETTING_PREFIX)) continue;
      const rest = key.slice(ICON_SETTING_PREFIX.length);
      const dot = rest.indexOf('.');
      const target = rest.slice(0, dot) as IconTarget;
      if (dot < 0 || !targets.has(target)) continue;
      const value = iconOf(settings, target, rest.slice(dot + 1));
      if (value) icons.set(rest, value);
    }
    return (this.snapshot = { targets, icons });
  };
}

function same(a: Snapshot, b: Snapshot): boolean {
  if (a.targets.size !== b.targets.size || a.icons.size !== b.icons.size) return false;
  for (const target of a.targets) if (!b.targets.has(target)) return false;
  for (const [key, value] of a.icons) if (b.icons.get(key) !== value) return false;
  return true;
}

const stores = new WeakMap<Source, IconStore>();
function storeOf(source: Source): IconStore {
  let store = stores.get(source);
  if (!store) {
    store = new IconStore(source);
    stores.set(source, store);
  }
  return store;
}

const nothing = () => () => undefined;
const none = () => NONE;

/** The notebook's icons as they change: the notebook in scope unless one is given. */
function useIcons(given?: Source | null): Snapshot {
  const scope = useSource();
  const source = given === undefined ? scope : given;
  const store = source ? storeOf(source) : null;
  return useSyncExternalStore(store?.subscribe ?? nothing, store?.get ?? none, store?.get ?? none);
}

/** A note's, folder's or tag's icon, or null for none (or while no plugin adds icons). */
export function useItemIcon(target: IconTarget, id: string, source?: Source | null): string | null {
  return useIcons(source).icons.get(`${target}.${id}`) ?? null;
}

/** Whether Set Icon… is offered for `target` in the notebook: a plugin that adds icons is on. */
export function useCanSetIcon(target: IconTarget, source?: Source | null): boolean {
  return useIcons(source).targets.has(target);
}

/** Sets an icon (`lucide:<name>` or a character) on a note, folder or tag; null removes it. */
export function setItemIcon(
  source: Source,
  target: IconTarget,
  id: string,
  value: string | null,
): void {
  source.workspace.setSetting(iconSetting(target, id), value ?? undefined);
}

// ---------------------------------------------------------------------------
// Set Icon…: one picker for the whole window, opened from any menu.

interface Asked {
  readonly source: Source;
  readonly target: IconTarget;
  readonly id: string;
  readonly current: string | null;
}

let asked: Asked | null = null;
const askListeners = new Set<() => void>();
const askChanged = () => {
  for (const listener of askListeners) listener();
};

/** Opens the icon picker for a note, folder or tag. */
export function askForIcon(source: Source, target: IconTarget, id: string): void {
  asked = {
    source,
    target,
    id,
    current: storeOf(source).get().icons.get(`${target}.${id}`) ?? null,
  };
  askChanged();
}

export const subscribeAsked = (listener: () => void) => {
  askListeners.add(listener);
  return () => askListeners.delete(listener);
};
export const readAsked = () => asked;

/** Closes the icon picker. */
export function closeAsked(): void {
  asked = null;
  askChanged();
}
