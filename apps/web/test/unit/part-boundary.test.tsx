// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { lazyPart } from '../../src/shell/lazy-part';
import { PartBoundary } from '../../src/shell/PartBoundary';

// A part that can't be drawn says so in its own place; the rest of the window stays.

let root: Root;
let host: HTMLDivElement;

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  // React logs what a boundary catches.
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.restoreAllMocks();
});

/** Runs `change`, and lets the part it asks for come or fail. */
const settle = (change: () => void) =>
  act(async () => {
    change();
    await Promise.resolve();
  });

const problem = () => host.querySelector('[data-testid="part-problem"]');
const retry = () => host.querySelector<HTMLButtonElement>('[data-testid="part-retry"]')!;

describe('a part whose code loads when it first shows', () => {
  it('says it could not load, keeps what is beside it, and loads on Try Again', async () => {
    const load = vi
      .fn<() => Promise<(props: { readonly name: string }) => React.JSX.Element>>()
      .mockRejectedValueOnce(new TypeError('Failed to fetch dynamically imported module'))
      .mockResolvedValue(({ name }) => <p data-testid="graph">Graph of {name}</p>);
    const Graph = lazyPart(load, { what: 'the Graph', loading: <p>Loading…</p> });
    await settle(() =>
      root.render(
        <>
          <nav>Sidebar</nav>
          <Graph name="Garden" />
        </>,
      ),
    );
    expect(problem()?.querySelector('h2')?.textContent).toBe('Couldn’t Load the Graph');
    expect(host.querySelector('nav')).not.toBeNull();

    await settle(() => retry().click());
    expect(problem()).toBeNull();
    expect(host.querySelector('[data-testid="graph"]')?.textContent).toBe('Graph of Garden');
    expect(load).toHaveBeenCalledTimes(2);
  });

  it('shows again elsewhere once it has loaded, without asking for it twice', async () => {
    const load = vi.fn(() => Promise.resolve(() => <p data-testid="graph">Graph</p>));
    const Graph = lazyPart(load, { what: 'the Graph', loading: null });
    await settle(() => root.render(<Graph key="a" />));
    await settle(() => root.render(<Graph key="b" />));
    expect(host.querySelector('[data-testid="graph"]')).not.toBeNull();
    expect(load).toHaveBeenCalledTimes(1);
  });
});

describe('a page that throws', () => {
  function Page({ broken }: { readonly broken: boolean }) {
    if (broken) throw new Error('boom');
    return <p data-testid="page">Page</p>;
  }

  it('starts clean when another page takes its place', () => {
    act(() =>
      root.render(
        <PartBoundary resetKey="one">
          <Page broken />
        </PartBoundary>,
      ),
    );
    expect(problem()?.querySelector('h2')?.textContent).toBe('Something Went Wrong');
    act(() =>
      root.render(
        <PartBoundary resetKey="two">
          <Page broken={false} />
        </PartBoundary>,
      ),
    );
    expect(problem()).toBeNull();
    expect(host.querySelector('[data-testid="page"]')).not.toBeNull();
  });
});
