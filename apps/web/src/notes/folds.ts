/**
 * Whether each toggle in a note is open: per device (T11), so it lives in
 * localStorage, never in the note's Y.Doc. One entry per note holds its
 * toggles' states by key (`calloutKey`). Storage can be missing or throw
 * (private windows, blocked site data); toggles then start in their default
 * state and remember changes until the page closes.
 */
import type { FoldState } from '@penmoss/editor';
import { devicePref } from '../shell/device-pref';

export const FOLDS_PREFIX = 'penmoss.folds.';
/** Toggles remembered per note; older ones are dropped first (a toggle renamed often adds keys). */
export const MAX_FOLDS_PER_NOTE = 200;

type FoldStorage = Pick<Storage, 'getItem' | 'setItem'>;

function parseFolds(stored: string | null): Record<string, boolean> {
  try {
    const parsed: unknown = JSON.parse(stored ?? '{}');
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    return Object.fromEntries(
      Object.entries(parsed).filter(
        (entry): entry is [string, boolean] => typeof entry[1] === 'boolean',
      ),
    );
  } catch {
    return {};
  }
}

/** The note's toggles in `storage` (this page's `localStorage` in the app), a device preference. */
export function localFoldState(noteId: string, storage: FoldStorage | null): FoldState {
  const folds = devicePref(`${FOLDS_PREFIX}${noteId}`, {
    parse: parseFolds,
    serialise: (state: Record<string, boolean>) => JSON.stringify(state),
    // A note's toggles are only ever written, never removed.
    storage: () =>
      storage && {
        getItem: (key) => storage.getItem(key),
        setItem: (key, value) => storage.setItem(key, value),
        removeItem: () => undefined,
      },
  });
  return {
    isOpen: (toggle) => folds.read()[toggle],
    setOpen(toggle, open) {
      // Read afresh: another tab may have folded other toggles in this note.
      const merged = { ...folds.read() };
      delete merged[toggle];
      const entries = Object.entries(merged).slice(-(MAX_FOLDS_PER_NOTE - 1));
      folds.write({ ...Object.fromEntries(entries), [toggle]: open });
    },
  };
}
