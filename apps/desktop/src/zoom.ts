/**
 * View → Actual Size, Zoom In and Zoom Out (A2056): how large the whole app is drawn, on this Mac,
 * in every window. Chromium keeps one zoom for a page's origin, so the windows change together; what
 * is the window's own follows here: the traffic lights stay centred on the first row, and Quick
 * Capture's window grows with its page.
 */
import { TITLE_BAR_ROW, TRAFFIC_LIGHTS } from './mac-window';

export const ZOOM_STEPS: readonly number[] = [0.8, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2];

export type ZoomChange = 'in' | 'out' | 'reset';

/** The kept zoom, or 1 for anything that isn't one of the steps. */
export const parseZoom = (value: unknown): number =>
  typeof value === 'number' && ZOOM_STEPS.includes(value) ? value : 1;

/** The next step from `zoom`; the last one stays. */
export function nextZoom(zoom: number, change: ZoomChange): number {
  if (change === 'reset') return 1;
  const at = ZOOM_STEPS.indexOf(parseZoom(zoom));
  return ZOOM_STEPS[at + (change === 'in' ? 1 : -1)] ?? zoom;
}

/** Where the traffic lights go, in the window's own points: centred on the first row as drawn. */
export const lightsAt = (zoom: number): { x: number; y: number } => ({
  x: TRAFFIC_LIGHTS.x,
  y: Math.round((TITLE_BAR_ROW * zoom - TRAFFIC_LIGHTS.height) / 2),
});
