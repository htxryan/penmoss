/** Which rows are drawn in virtualised lists (A1793, PEN-409): fixed spans and variable offsets. */
import { describe, expect, it } from 'vitest';
import { drawnSpans, offsetWindow, OVERSCAN, VIRTUAL_FROM } from '../../src/shell/virtual-window';

const H = 28;
const view = (fromRow: number, rows: number) => ({
  top: fromRow * H,
  bottom: (fromRow + rows) * H,
});

describe('the rows drawn', () => {
  it('are every row in a tree of few', () => {
    expect(drawnSpans(0, null, 0, [])).toEqual([]);
    expect(drawnSpans(VIRTUAL_FROM, view(100, 20), H, [])).toEqual([{ from: 0, to: VIRTUAL_FROM }]);
  });

  it('are the first rows until the rows’ height and the view are known', () => {
    expect(drawnSpans(5000, null, 0, [])).toEqual([{ from: 0, to: 2 * OVERSCAN }]);
    expect(drawnSpans(5000, view(1000, 20), 0, [])).toEqual([{ from: 0, to: 2 * OVERSCAN }]);
  });

  it('cover what shows with a margin each way, and move only every so many rows', () => {
    const [span] = drawnSpans(5000, view(1000, 25), H, []);
    expect(span!.from).toBeLessThanOrEqual(1000 - OVERSCAN + OVERSCAN);
    expect(span!.from).toBeLessThanOrEqual(1000);
    expect(span!.to).toBeGreaterThanOrEqual(1025 + OVERSCAN - 1);
    expect(span!.from % OVERSCAN).toBe(0);
    expect(span!.to % OVERSCAN === 0 || span!.to === 5000).toBe(true);
    // A scroll of a few rows draws the same rows.
    expect(drawnSpans(5000, view(1003, 25), H, [])).toEqual(
      drawnSpans(5000, view(1001, 25), H, []),
    );
    for (let first = 0; first < 5000; first += 37) {
      const [each] = drawnSpans(5000, view(first, 25), H, []);
      expect(each!.from).toBeLessThanOrEqual(first);
      expect(each!.to).toBeGreaterThanOrEqual(Math.min(5000, first + 25));
      expect(each!.to - each!.from).toBeLessThanOrEqual(25 + 4 * OVERSCAN);
    }
  });

  it('stop at the ends', () => {
    expect(drawnSpans(5000, view(-50, 25), H, [])[0]!.from).toBe(0);
    expect(drawnSpans(5000, view(4990, 25), H, []).at(-1)!.to).toBe(5000);
    // Scrolled past the tree (it is above the view): its last rows.
    const past = drawnSpans(5000, view(6000, 25), H, []);
    expect(past.at(-1)!.to).toBe(5000);
  });

  it('include each pinned row, merged with what touches it, in order', () => {
    const spans = drawnSpans(5000, view(1000, 25), H, [3, 4, 4999, 1001, -1, 7000, 2.5]);
    expect(spans[0]).toEqual({ from: 3, to: 5 });
    expect(spans.at(-1)).toEqual({ from: 4999, to: 5000 });
    expect(spans).toHaveLength(3);
    for (let i = 1; i < spans.length; i++) expect(spans[i]!.from).toBeGreaterThan(spans[i - 1]!.to);
  });
});

describe('offsetWindow', () => {
  it('handles empty offset tables cleanly', () => {
    expect(offsetWindow([0], 0, 400, 100)).toEqual({
      first: 0,
      last: 0,
      topSpacer: 0,
      bottomSpacer: 0,
      totalHeight: 0,
    });
  });

  it('matches linear scan over mixed group and row heights across scroll offsets', () => {
    const offsets: number[] = [0];
    for (let i = 0; i < 200; i++) {
      offsets.push(offsets.at(-1)! + (i % 11 === 0 ? 32 : 36));
    }
    const total = offsets.at(-1)!;
    for (const scrollTop of [0, 15, 320, 1400, 3800, total - 100, total + 200]) {
      const got = offsetWindow(offsets, scrollTop, 400, 36 * 6);
      const startY = Math.max(0, scrollTop - 36 * 6);
      const endY = scrollTop + 400 + 36 * 6;
      let wantFirst = 0;
      while (wantFirst < 200 && offsets[wantFirst + 1]! <= startY) wantFirst++;
      let wantLast = wantFirst;
      while (wantLast < 200 && offsets[wantLast]! < endY) wantLast++;
      expect(got).toEqual({
        first: wantFirst,
        last: wantLast,
        topSpacer: offsets[wantFirst]!,
        bottomSpacer: total - offsets[wantLast]!,
        totalHeight: total,
      });
    }
  });
});
