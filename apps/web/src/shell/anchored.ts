/**
 * Where a floating panel goes beside what opened it (T15 of PEN-219): below it, or above when
 * there is more room there, and moved along so it stays inside the window. Viewport pixels: the
 * panel is `position: fixed`. A floating comment sits on its passage (T52 item 5), All Tabs under
 * its button, a context menu at the pointer; Menu and Settings' (i) hang from their button in CSS
 * and share the rest of the popover (`usePopover`).
 */
import { useLayoutEffect, useState, type CSSProperties, type RefObject } from 'react';

export interface Box {
  readonly top: number;
  readonly bottom: number;
  readonly left: number;
  readonly right: number;
}

export interface AnchoredPlace {
  readonly top: number;
  readonly left: number;
  /** Which side of its anchor it is on. */
  readonly side: 'below' | 'above';
}

/** Space between the anchor and the panel, and between the panel and the window's edge. */
export const POPOVER_GAP = 8;

export interface PlaceOptions {
  /** Its left edge on the anchor's (`start`), or its right edge on the anchor's right (`end`). */
  readonly align?: 'start' | 'end';
  /** Start-aligned, it goes left of the anchor's right edge when it would pass the window's. */
  readonly flip?: boolean;
  /** Between the anchor and the panel. */
  readonly gap?: number;
  /** Between the panel and the window's edge. */
  readonly margin?: number;
}

export function placeAnchored(
  anchor: Box,
  size: { readonly width: number; readonly height: number },
  viewport: { readonly width: number; readonly height: number },
  { align = 'start', flip = false, gap = POPOVER_GAP, margin = POPOVER_GAP }: PlaceOptions = {},
): AnchoredPlace {
  const below = viewport.height - anchor.bottom - gap;
  const above = anchor.top - gap;
  // Below when it fits there, or when there is no more room above.
  const side = size.height + margin <= below || below >= above ? 'below' : 'above';
  const wantedTop = side === 'below' ? anchor.bottom + gap : anchor.top - gap - size.height;
  const top = Math.max(margin, Math.min(wantedTop, viewport.height - size.height - margin));
  const endAligned =
    align === 'end' || (flip && anchor.left + size.width + margin > viewport.width);
  const wantedLeft = endAligned ? anchor.right - size.width : anchor.left;
  const left = Math.max(margin, Math.min(wantedLeft, viewport.width - size.width - margin));
  return { top, left, side };
}

/** A point as a box, for a panel opened at the pointer. */
export function pointBox(x: number, y: number): Box {
  return { top: y, bottom: y, left: x, right: x };
}

/**
 * Places `panel` beside `anchor()` once it is drawn and measured, and again when `deps` change;
 * null until then, when `anchoredStyle` keeps it hidden (a hidden panel cannot take focus, so
 * focus it once placed). Null from `anchor` leaves it where it was.
 */
export function useAnchoredPlace(
  panel: RefObject<HTMLElement | null>,
  anchor: () => Box | null | undefined,
  deps: readonly unknown[],
  options: PlaceOptions = {},
): AnchoredPlace | null {
  const [place, setPlace] = useState<AnchoredPlace | null>(null);
  useLayoutEffect(() => {
    const element = panel.current;
    const box = anchor();
    if (!element || !box) {
      setPlace(null);
      return;
    }
    setPlace(
      placeAnchored(
        box,
        { width: element.offsetWidth, height: element.offsetHeight },
        { width: window.innerWidth, height: window.innerHeight },
        options,
      ),
    );
    // The caller names what moves it, in `deps`.
  }, deps);
  return place;
}

/** Where a fixed panel is drawn: at its place, or hidden at the top left until it has one. */
export function anchoredStyle(place: AnchoredPlace | null): CSSProperties {
  return place
    ? { top: `${place.top}px`, left: `${place.left}px` }
    : { top: 0, left: 0, visibility: 'hidden' };
}

/**
 * Lets a menu scroll where the window ends below it (a short window, or a zoomed-in one):
 * its last items were past the edge, out of reach. `data-scrolls` says so, for its flyouts,
 * which a scrolling menu would clip (`SubMenu`).
 */
export function fitMenuBelow(menu: HTMLElement): void {
  const { scrollTop } = menu;
  menu.style.maxHeight = '';
  delete menu.dataset['scrolls'];
  const room = window.innerHeight - POPOVER_GAP - menu.getBoundingClientRect().top;
  if (menu.offsetHeight <= room) return;
  menu.style.maxHeight = `${Math.max(120, Math.floor(room))}px`;
  menu.dataset['scrolls'] = '';
  menu.scrollTop = scrollTop;
}
