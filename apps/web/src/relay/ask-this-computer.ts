/** Is This Your Computer? (PEN-202) in a root of its own, before the app renders. */
import { createElement } from 'react';
import { createRoot } from 'react-dom/client';
import type { BrowserMode } from './this-browser';
import { ThisComputerQuestion } from './ThisComputer';

/** Asks, and answers once a button is chosen. */
export function askThisComputer(): Promise<BrowserMode> {
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  return new Promise((resolve) => {
    root.render(
      createElement(ThisComputerQuestion, {
        answer: (mode: BrowserMode) => {
          root.unmount();
          host.remove();
          resolve(mode);
        },
      }),
    );
  });
}
