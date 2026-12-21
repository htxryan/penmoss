import { renderToString } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { App } from '../../src/App';
import { InSources, oneSource, type OneSource } from './support/one-source';

let one: OneSource;
beforeEach(async () => {
  one = await oneSource();
});
afterEach(() => one.stop());

function render(pathname: string): string {
  return renderToString(
    <InSources sources={one.sources}>
      <App location={{ pathname, search: '' }} />
    </InSources>,
  );
}

describe('Settings → Sidebar (Display until PEN-146) after the T53 pass', () => {
  it('names the Quick Access setting as A984 does', () => {
    const html = render('/settings/sidebar');
    // Under Quick Access, on its own row (PEN-146).
    const row = html.slice(html.indexOf('data-setting="quick-access"'));
    expect(row.slice(0, row.indexOf('</li>'))).toContain('Show Notebook Names');
    expect(html).not.toContain('notebook under its title');
  });

  it('draws the Recent Notes count as a − and + stepper on its row, as on Android (PEN-146)', () => {
    const html = render('/settings/sidebar');
    const row = html.slice(html.indexOf('data-setting="recent-notes"'));
    const recent = row.slice(0, row.indexOf('</li>'));
    expect(recent).toContain('Shows 10 notes');
    expect(recent).toMatch(/<output[^>]*data-testid="recent-count"[^>]*>10<\/output>/);
    expect(recent).toContain('aria-label="Fewer Recent Notes"');
    expect(recent).toContain('aria-label="More Recent Notes"');
  });
});
