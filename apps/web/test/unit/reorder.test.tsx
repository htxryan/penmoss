// @vitest-environment happy-dom
/** Reordering along vertical and horizontal axes (PEN-146, PEN-409). */
import { act, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, describe, expect, it } from 'vitest';
import { useReorder } from '../../src/shell/reorder';

let cleanup: (() => void) | null = null;
afterEach(() => {
  cleanup?.();
  cleanup = null;
});

function HorizontalStrip({ initial }: { readonly initial: readonly string[] }) {
  const [ids, setIds] = useState(initial);
  const reorder = useReorder({
    ids,
    type: 'application/x-test-tab',
    axis: 'horizontal',
    onMove: (id, index) => {
      setIds((current) => {
        const rest = current.filter((each) => each !== id);
        rest.splice(index, 0, id);
        return rest;
      });
    },
    describe: (id, index, total) => `${id} moved to ${index + 1} of ${total}.`,
  });
  return (
    <div>
      {ids.map((id) => (
        <span key={id} data-item={id} {...reorder.rowProps(id)} {...reorder.handleProps(id)}>
          <button type="button" data-tab={id}>
            {id}
          </button>
        </span>
      ))}
      <p role="status">{reorder.said}</p>
    </div>
  );
}

describe('useReorder horizontal axis', () => {
  it('moves tabs with Alt+ArrowRight and Alt+ArrowLeft and announces the move', () => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    const host = document.createElement('div');
    document.body.append(host);
    const root = createRoot(host);
    cleanup = () => {
      act(() => root.unmount());
      host.remove();
    };

    act(() => root.render(<HorizontalStrip initial={['Table', 'Board', 'Cards']} />));
    const order = () =>
      [...host.querySelectorAll<HTMLElement>('[data-item]')].map((el) => el.dataset['item']);
    expect(order()).toEqual(['Table', 'Board', 'Cards']);

    const firstHandle = host.querySelector<HTMLElement>('[data-item="Table"]')!;
    expect(firstHandle.getAttribute('aria-keyshortcuts')).toBe('Alt+ArrowLeft Alt+ArrowRight');

    // Alt+ArrowRight from the child tab button moves Table right past Board.
    const tabButton = host.querySelector<HTMLButtonElement>('[data-tab="Table"]')!;
    act(() => {
      tabButton.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'ArrowRight', altKey: true, bubbles: true }),
      );
    });
    expect(order()).toEqual(['Board', 'Table', 'Cards']);
    expect(host.querySelector('[role="status"]')?.textContent).toBe('Table moved to 2 of 3.');

    // ArrowUp / ArrowDown are ignored on a horizontal strip.
    act(() => {
      tabButton.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'ArrowDown', altKey: true, bubbles: true }),
      );
    });
    expect(order()).toEqual(['Board', 'Table', 'Cards']);

    // Alt+ArrowLeft moves Table back to 1 of 3.
    act(() => {
      tabButton.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'ArrowLeft', altKey: true, bubbles: true }),
      );
    });
    expect(order()).toEqual(['Table', 'Board', 'Cards']);
    expect(host.querySelector('[role="status"]')?.textContent).toBe('Table moved to 1 of 3.');
  });
});
