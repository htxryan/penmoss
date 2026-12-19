/**
 * Search Settings' state (PEN-146): the query and what it finds, for the field and the results
 * (SettingsSearch.tsx), and how an opened result is shown on its page (`revealSetting`).
 */
import { useId, useRef, useState, type RefObject } from 'react';
import type { SettingsSection } from '../router';
import { useFeaturesAnywhere } from '../plugins/features';
import { SETTINGS_INDEX, searchSettings, type SettingMatch } from './settings-index';

export interface SettingsSearchState {
  readonly query: string;
  readonly setQuery: (query: string) => void;
  readonly results: readonly SettingMatch[];
  readonly clear: () => void;
  readonly input: RefObject<HTMLInputElement | null>;
  /** The results list's id, which the field controls. */
  readonly listId: string;
}

export function useSettingsSearch(shown: readonly SettingsSection[]): SettingsSearchState {
  const [query, setQuery] = useState('');
  const input = useRef<HTMLInputElement>(null);
  const listId = useId();
  // A few dozen entries: searched on each render, no memo needed.
  // A setting of a built-in plugin's feature only while the plugin is on (PEN-389).
  const featureOn = useFeaturesAnywhere();
  const results = searchSettings(query, shown, SETTINGS_INDEX, featureOn);
  return { query, setQuery, results, clear: () => setQuery(''), input, listId };
}

/** How long a setting a result opened stays marked. */
const MARKED_MS = 2000;

/**
 * Scrolls to `[data-setting=id]` in `root` once it shows (a page may draw it after reading its
 * state), marks it for a moment and puts focus on its first control. Gives up after about a
 * second, leaving the page at its top. A row in a closed `<details>` opens it first. Answers the
 * cleanup.
 */
export function revealSetting(root: HTMLElement | null, id: string, done: () => void): () => void {
  let frame = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let tries = 0;
  /** Looks again next frame, for up to a second, then gives up. */
  const retry = () => {
    if (++tries < 60) frame = requestAnimationFrame(find);
    else done();
  };
  const find = () => {
    const row = root?.querySelector<HTMLElement>(`[data-setting="${CSS.escape(id)}"]`);
    if (!row) {
      return retry();
    }
    // A row in a closed disclosure (Privacy's Advanced, PEN-137): open it first.
    const folded = row.closest<HTMLDetailsElement>('details:not([open])');
    if (folded) {
      folded.open = true;
      return retry();
    }
    // On a page with Settings and Preview tabs (A1633), a row on the tab not shown: show its tab.
    const panel = row.closest<HTMLElement>('[role="tabpanel"][hidden]');
    if (panel) {
      root?.querySelector<HTMLElement>(`[aria-controls="${CSS.escape(panel.id)}"]`)?.click();
      return retry();
    }
    row.scrollIntoView?.({ block: 'center' });
    row.setAttribute('data-found', '');
    const control = row.querySelector<HTMLElement>(
      'input:not([disabled]), select:not([disabled]), textarea:not([disabled]), button:not([disabled]), a[href]',
    );
    control?.focus({ preventScroll: true });
    timer = setTimeout(() => {
      row.removeAttribute('data-found');
      done();
    }, MARKED_MS);
  };
  find();
  return () => {
    cancelAnimationFrame(frame);
    if (timer !== undefined) clearTimeout(timer);
    root?.querySelector('[data-found]')?.removeAttribute('data-found');
  };
}
