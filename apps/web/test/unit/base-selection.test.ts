import { describe, expect, it } from 'vitest';
import { toggleSelection } from '../../src/bases/selection';

describe('toggleSelection', () => {
  const ordered = ['a', 'b', 'c', 'd', 'e'];

  it('toggles individual items and updates the anchor', () => {
    const first = toggleSelection(new Set(), ordered, 'b', null, false);
    expect([...first.next]).toEqual(['b']);
    expect(first.anchor).toBe('b');

    const second = toggleSelection(first.next, ordered, 'd', first.anchor, false);
    expect([...second.next]).toEqual(['b', 'd']);
    expect(second.anchor).toBe('d');

    const removed = toggleSelection(second.next, ordered, 'b', second.anchor, false);
    expect([...removed.next]).toEqual(['d']);
    expect(removed.anchor).toBe('b');
  });

  it('selects an inclusive range on shift-click in either direction', () => {
    const forward = toggleSelection(new Set(['b']), ordered, 'd', 'b', true);
    expect([...forward.next]).toEqual(['b', 'c', 'd']);
    expect(forward.anchor).toBe('b');

    const backward = toggleSelection(new Set(['d']), ordered, 'b', 'd', true);
    expect([...backward.next]).toEqual(['d', 'b', 'c']);
    expect(backward.anchor).toBe('d');
  });

  it('falls back to toggling when shift-clicked with no anchor or missing anchor', () => {
    const noAnchor = toggleSelection(new Set(), ordered, 'c', null, true);
    expect([...noAnchor.next]).toEqual(['c']);
    expect(noAnchor.anchor).toBe('c');

    const staleAnchor = toggleSelection(new Set(), ordered, 'c', 'gone', true);
    expect([...staleAnchor.next]).toEqual(['c']);
    expect(staleAnchor.anchor).toBe('c');
  });
});
