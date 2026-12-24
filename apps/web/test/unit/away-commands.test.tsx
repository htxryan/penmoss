// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { App } from '../../src/App';
import { InSources, oneSource, type OneSource } from './support/one-source';

let unmount = () => undefined as void;
let one: OneSource;
beforeEach(async () => {
  localStorage.clear();
  one = await oneSource();
});
afterEach(() => {
  unmount();
  one.stop();
  history.replaceState(null, '', '/');
});

// A2051: Settings stands in for the whole shell, whose New Note did nothing there.
it('makes a note from Settings with New Note’s keys', () => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  history.replaceState(null, '', '/settings');
  const container = document.createElement('div');
  document.body.append(container);
  const root = createRoot(container);
  unmount = () => {
    act(() => root.unmount());
    container.remove();
  };
  act(() =>
    root.render(
      <InSources sources={one.sources}>
        <App />
      </InSources>,
    ),
  );
  expect(container.querySelector('main.settings-shell')).not.toBeNull();
  const before = one.source.notes.list().length;
  const event = new KeyboardEvent('keydown', {
    key: 'n',
    code: 'KeyN',
    altKey: true,
    bubbles: true,
  });
  // happy-dom reports AltGraph held whenever Alt is; a browser does not.
  Object.defineProperty(event, 'getModifierState', { value: () => false });
  act(() => {
    document.body.dispatchEvent(event);
  });
  expect(location.pathname).toMatch(/^\/notes\//);
  expect(one.source.notes.list()).toHaveLength(before + 1);
});
