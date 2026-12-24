import { describe, expect, it } from 'vitest';
import { TITLE_BAR_ROW, TRAFFIC_LIGHTS } from '../../src/mac-window';
import { lightsAt, nextZoom, parseZoom, ZOOM_STEPS } from '../../src/zoom';

describe('the app’s zoom (A2056)', () => {
  it('goes a step at a time, stays at either end, and comes back to the actual size', () => {
    expect(nextZoom(1, 'in')).toBe(1.1);
    expect(nextZoom(1, 'out')).toBe(0.9);
    expect(nextZoom(ZOOM_STEPS.at(-1)!, 'in')).toBe(ZOOM_STEPS.at(-1));
    expect(nextZoom(ZOOM_STEPS[0]!, 'out')).toBe(ZOOM_STEPS[0]);
    expect(nextZoom(1.75, 'reset')).toBe(1);
  });

  it('reads anything but a step as the actual size', () => {
    expect(parseZoom(1.25)).toBe(1.25);
    for (const odd of [0, -1, 50, 1.3, NaN, '1.25', null, undefined])
      expect(parseZoom(odd)).toBe(1);
  });

  it('centres the traffic lights on the first row at every step', () => {
    expect(lightsAt(1)).toEqual({ x: TRAFFIC_LIGHTS.x, y: TRAFFIC_LIGHTS.y });
    for (const zoom of ZOOM_STEPS) {
      const { y } = lightsAt(zoom);
      expect(Math.abs(y + TRAFFIC_LIGHTS.height / 2 - (TITLE_BAR_ROW * zoom) / 2)).toBeLessThan(1);
      expect(y).toBeGreaterThan(0);
    }
  });
});
