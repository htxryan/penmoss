import { useCallback } from 'react';
import { devicePref, useDevicePref, type DevicePref } from './device-pref';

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
