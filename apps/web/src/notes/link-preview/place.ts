/**
 * Where the link preview (PEN-369) goes: below its link, or above it when there is more room
 * there, never over it; as tall as that side allows, inside the window's edges.
 */
const GAP = 6;
const EDGE = 8;

export interface Rect {
  readonly top: number;
  readonly left: number;
  readonly width: number;
  readonly height: number;
}

export interface Placement {
  readonly left: number;
  readonly top: number;
  /** The most it may grow to on its side; its content scrolls past it. */
  readonly maxHeight: number;
  readonly side: 'below' | 'above';
}

export function placePreview(
  anchor: Rect,
  size: { readonly width: number; readonly height: number },
  view: { readonly width: number; readonly height: number },
): Placement {
  const left = Math.max(EDGE, Math.min(anchor.left, view.width - EDGE - size.width));
  const below = view.height - EDGE - (anchor.top + anchor.height + GAP);
  const above = anchor.top - GAP - EDGE;
  if (size.height <= below || below >= above) {
    return {
      left,
      top: anchor.top + anchor.height + GAP,
      maxHeight: Math.max(0, below),
      side: 'below',
    };
  }
  const height = Math.min(size.height, above);
  return { left, top: anchor.top - GAP - height, maxHeight: Math.max(0, above), side: 'above' };
}
