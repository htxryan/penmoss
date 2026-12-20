import { describe, expect, it } from 'vitest';
import { appCss } from './support/app-css';

const css = appCss();

/** The declarations of the first rule whose selector is exactly `selector`. */
function rule(selector: string): string {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`(?:^|\\n)${escaped}\\s*\\{([^}]*)\\}`).exec(css)?.[1] ?? '';
}

describe('the note panel after the T53 pass', () => {
  it('keeps History’s current entry (a div, padded and bordered) inside the panel', () => {
    expect(rule('.history-entry')).toMatch(/box-sizing:\s*border-box/);
    expect(rule('.history-entry')).toMatch(/width:\s*100%/);
  });
});
