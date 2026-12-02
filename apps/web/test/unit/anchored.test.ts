import { describe, expect, it } from 'vitest';
import { placeAnchored, pointBox, POPOVER_GAP } from '../../src/shell/anchored';

const VIEWPORT = { width: 1000, height: 800 };
const SIZE = { width: 300, height: 200 };
const box = (top: number, left = 100) => ({ top, bottom: top + 20, left, right: left + 80 });

describe('where a floating comment goes (T52 item 5)', () => {
  it('sits below its passage when it fits there', () => {
    expect(placeAnchored(box(100), SIZE, VIEWPORT)).toEqual({
      top: 120 + POPOVER_GAP,
      left: 100,
      side: 'below',
    });
  });

  it('flips above a passage near the bottom of the window', () => {
    expect(placeAnchored(box(700), SIZE, VIEWPORT)).toEqual({
      top: 700 - POPOVER_GAP - 200,
      left: 100,
      side: 'above',
    });
  });

  it('stays inside the window at its right edge, and when it fits on neither side', () => {
    expect(placeAnchored(box(100, 900), SIZE, VIEWPORT).left).toBe(1000 - 300 - POPOVER_GAP);
    const tall = placeAnchored(box(300), { width: 300, height: 700 }, VIEWPORT);
    expect(tall.side).toBe('below');
    expect(tall.top).toBe(800 - 700 - POPOVER_GAP);
  });

  it('follows its passage as the note scrolls, pinned to the window’s edge once it leaves', () => {
    expect(placeAnchored(box(50), SIZE, VIEWPORT).top).toBe(70 + POPOVER_GAP);
    expect(placeAnchored(box(-400), SIZE, VIEWPORT).top).toBe(POPOVER_GAP);
  });
});

describe('a panel beside its button or the pointer (T15 of PEN-219)', () => {
  it('hangs under its button with its right edge on the button’s (All Tabs)', () => {
    const button = { top: 40, bottom: 70, left: 700, right: 730 };
    expect(placeAnchored(button, SIZE, VIEWPORT, { align: 'end', gap: 4 })).toEqual({
      top: 74,
      left: 430,
      side: 'below',
    });
  });

  it('opens at the pointer, flipped left of and above it near the window’s far corner', () => {
    expect(placeAnchored(pointBox(200, 100), SIZE, VIEWPORT, { flip: true, gap: 0 })).toEqual({
      top: 100,
      left: 200,
      side: 'below',
    });
    expect(placeAnchored(pointBox(900, 700), SIZE, VIEWPORT, { flip: true, gap: 0 })).toEqual({
      top: 500,
      left: 600,
      side: 'above',
    });
  });
});
