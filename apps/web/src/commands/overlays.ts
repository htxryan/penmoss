/**
 * One overlay registry for the web app (T6 of PEN-401): replaces the five identical `*Request`
 * singletons (`moveRequest`, `newBaseRequest`, `templateRequest`, `newItemRequest`, `tagSearch`)
 * with one `createStore<Overlay>(null)` and centralised focus restoration.
 */
import type { KindManifest } from '@penmoss/plugins';
import { useSyncExternalStore } from 'react';
import type { FeedbackSnapshot } from '../feedback';
import type { TagSearch } from '../search';
import type { GitSource } from '../sources';
import { createStore } from '../store';
import type { PaletteMode } from './Palette';

interface NewBaseAsk {
  /** The notebook the base goes in (null: the scope the overlays are in). */
  readonly source: GitSource | null;
  /** The folder it goes in, and its notes start from; null for the top level. */
  readonly folderId: string | null;
}

interface NewItemAsk {
  /** The notebook the item goes in (null: the scope the overlays are in). */
  readonly source: GitSource | null;
  /** The folder it goes in; null for the top level. */
  readonly folderId: string | null;
  readonly pluginId: string;
  readonly kind: KindManifest;
}

export type TemplateAsk =
  | {
      readonly mode: 'new';
      /** The notebook the note goes in (null: the scope the overlays are in). */
      readonly source: GitSource | null;
      /** The folder it goes in; null for the top level. */
      readonly folderId: string | null;
      /** The template, when it is known (a folder's template): no picker shows. */
      readonly templateId?: string;
    }
  | { readonly mode: 'insert'; readonly noteId: string };

export type ActiveOverlay =
  | { readonly kind: 'palette'; readonly mode: PaletteMode }
  | { readonly kind: 'recent'; readonly index: number; readonly held: boolean }
  | { readonly kind: 'cheatsheet' }
  /** With a tag's notes listed, from choosing the tag (finding 9 of Ryan's review of #192). */
  | { readonly kind: 'search'; readonly tag?: TagSearch }
  | { readonly kind: 'themes' }
  | { readonly kind: 'capture' }
  /** File → Import Obsidian Vault… (PEN-208 T5). */
  | { readonly kind: 'importObsidian' }
  | { readonly kind: 'move'; readonly noteIds: readonly string[] }
  | { readonly kind: 'feedback'; readonly snapshot: FeedbackSnapshot }
  /** Guided New Base's steps (PEN-274), in the notebook and folder New Base was chosen in. */
  | { readonly kind: 'newBase'; readonly ask: NewBaseAsk }
  | { readonly kind: 'newItem'; readonly ask: NewItemAsk }
  /** New Note from Template… and Insert Template… (PEN-363). */
  | { readonly kind: 'template'; readonly ask: TemplateAsk }
  /** Note Composer (PEN-373): Extract to New Note… and Merge into Note…. */
  | { readonly kind: 'extract'; readonly noteId: string }
  | { readonly kind: 'merge'; readonly noteId: string };

export type Overlay = ActiveOverlay | null;

const overlayStore = createStore<Overlay>(null);

/** Where focus was before the current overlay chain opened, to give it back on close. */
let returnFocus: HTMLElement | null = null;

/** Opens an overlay, recording focus once for the whole overlay transition chain. */
export function openOverlay(next: ActiveOverlay): void {
  if (next.kind === 'move' && next.noteIds.length === 0) return;
  if (!returnFocus || !returnFocus.isConnected) {
    const focused = typeof document === 'undefined' ? null : document.activeElement;
    returnFocus = focused instanceof HTMLElement && focused !== document.body ? focused : null;
  }
  overlayStore.set(next);
}

/** Updates an already-open overlay without resetting `returnFocus` (e.g. stepping RecentSwitcher). */
export function updateOverlay(next: ActiveOverlay): void {
  overlayStore.set(next);
}

/** Overrides the target focus will return to on close (used by New Tab's picker, A1594). */
export function setOverlayReturnFocus(target: HTMLElement | null): void {
  returnFocus = target;
}

export function getOverlayReturnFocus(): HTMLElement | null {
  return returnFocus;
}

/** Closes the open overlay and returns the saved focus target (clearing it). */
export function takeOverlayClose(): HTMLElement | null {
  overlayStore.set(null);
  const target = returnFocus;
  returnFocus = null;
  return target;
}

/** The overlays that only pick something; the rest hold what someone has typed or set out to do. */
const PICKERS: ReadonlySet<ActiveOverlay['kind']> = new Set([
  'palette',
  'recent',
  'cheatsheet',
  'search',
  'themes',
]);

/** The picker open now, or null. */
export function openPicker(): Overlay {
  const overlay = overlayStore.get();
  return overlay && PICKERS.has(overlay.kind) ? overlay : null;
}

/**
 * Closes `picker` if it is still the overlay open: another page opened behind it (a link from
 * another app, Settings), or a menu's command did something else.
 */
export function closePicker(picker: Overlay): void {
  if (picker && overlayStore.get() === picker) takeOverlayClose();
}

export function useOverlay(): Overlay {
  return useSyncExternalStore(overlayStore.subscribe, overlayStore.get, overlayStore.get);
}
