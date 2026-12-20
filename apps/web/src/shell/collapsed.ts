import { useCallback } from 'react';
import { devicePref, useDevicePref, type DevicePref } from '../device-pref';

const panels = new Map<string, DevicePref<boolean>>();

/** A panel's collapsed state on this device, under `key` ("1" while collapsed). */
function collapsedPref(key: string): DevicePref<boolean> {
  let pref = panels.get(key);
  if (!pref) {
    pref = devicePref(key, {
      parse: (stored) => stored === '1',
      serialise: (collapsed) => (collapsed ? '1' : null),
    });
    panels.set(key, pref);
  }
  return pref;
}

/**
 * A sidebar panel's collapsed state, remembered on this device (T51: the Tags panel, A934, and
 * Quick Access, A946), under `key` in `localStorage` ("1" while collapsed). Open by default.
 */
export function useStoredCollapse(key: string): readonly [boolean, () => void] {
  const pref = collapsedPref(key);
  const [collapsed, setCollapsed] = useDevicePref(pref);
  const toggle = useCallback(() => setCollapsed(!pref.read()), [pref, setCollapsed]);
  return [collapsed, toggle] as const;
}

const opened = new Map<string, DevicePref<boolean>>();

/**
 * A section's open state, remembered on this device under `key` ("1" while open). Closed by
 * default: the AI Description section in Metadata (PEN-311 item 15).
 */
export function useStoredOpen(key: string): readonly [boolean, () => void] {
  let pref = opened.get(key);
  if (!pref) {
    pref = devicePref(key, {
      parse: (stored) => stored === '1',
      serialise: (open) => (open ? '1' : null),
    });
    opened.set(key, pref);
  }
  const current = pref;
  const [open, setOpen] = useDevicePref(current);
  const toggle = useCallback(() => setOpen(!current.read()), [current, setOpen]);
  return [open, toggle] as const;
}

const sets = new Map<string, DevicePref<ReadonlySet<string>>>();

/**
 * A set of ids remembered on this device under `key` (a JSON list): Quick Access's closed groups
 * (PEN-370). The toggle adds an id or takes it out.
 */
export function useStoredSet(key: string): readonly [ReadonlySet<string>, (id: string) => void] {
  let pref = sets.get(key);
  if (!pref) {
    pref = devicePref<ReadonlySet<string>>(key, {
      parse: (stored) => {
        try {
          const parsed: unknown = JSON.parse(stored ?? '[]');
          return new Set(
            Array.isArray(parsed)
              ? parsed.filter((id): id is string => typeof id === 'string')
              : [],
          );
        } catch {
          return new Set<string>();
        }
      },
      serialise: (ids) => (ids.size > 0 ? JSON.stringify([...ids]) : null),
    });
    sets.set(key, pref);
  }
  const current = pref;
  const [value, setValue] = useDevicePref(current);
  const toggle = useCallback(
    (id: string) => {
      const next = new Set(current.read());
      if (next.has(id)) next.delete(id);
      else next.add(id);
      setValue(next);
    },
    [current, setValue],
  );
  return [value, toggle] as const;
}
