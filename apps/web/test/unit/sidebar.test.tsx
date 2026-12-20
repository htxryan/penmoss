import { renderToString } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../../src/App';
import { mouseStep } from '../../src/shell/history';
import { InSources, oneSource, type OneSource } from './support/one-source';

let one: OneSource;
beforeEach(async () => {
  one = await oneSource();
});
afterEach(() => {
  one.stop();
  vi.unstubAllGlobals();
});

function setup() {
  const render = (pathname: string) =>
    renderToString(
      <InSources sources={one.sources}>
        <App location={{ pathname, search: '' }} />
      </InSources>,
    );
  return { render, workspace: one.source.workspace };
}

/** The HTML from `start` up to `end`. */
const between = (html: string, start: string, end: string) =>
  html.slice(html.indexOf(start), html.indexOf(end, html.indexOf(start)));

/** Every opening tag in `html` that has `marker`. */
const tagsWith = (html: string, marker: string) =>
  (html.match(/<(a|button)\b[^>]*>/g) ?? []).filter((tag) => tag.includes(marker));

describe('the sidebar (T51)', () => {
  it('has New Note and the shortcuts as one row of icon buttons, each named, with its keys in its tooltip (A932, T52)', () => {
    const html = setup().render('/');
    const row = between(html, 'class="sb-shortcuts"', 'class="sb-list"');
    const items = tagsWith(row, 'data-command=');
    expect(items.map((tag) => /aria-label="([^"]*)"/.exec(tag)?.[1])).toEqual([
      'New Note',
      'Search',
      // The Tags and Tasks pages, after Search (R2-9, PEN-214); neither has keys by default.
      'Tags',
      // All Properties, beside Tags; no keys by default either (A1929).
      'Properties',
      'Tasks',
      'Today',
      'This Week',
      'Graph',
      'Commands',
    ]);
    for (const tag of items) {
      expect(tag).toContain('icon-btn');
      // The keys are always in the tooltip now, not only on the rail; Tags and Tasks have none by default.
      if (tag.includes('data-command="app.tags"')) expect(tag).toContain('data-tip="Tags"');
      else if (tag.includes('data-command="app.properties"'))
        expect(tag).toContain('data-tip="Properties"');
      else if (tag.includes('data-command="app.tasks"')) expect(tag).toContain('data-tip="Tasks"');
      else expect(tag).toMatch(/data-tip="[^"]+\([^)]+\)"/);
    }
    // Icons alone: no visible label or keys beside them.
    expect(row).not.toContain('class="label"');
    expect(row).not.toContain('<kbd');
    // New Note leads, in the accent (shell/shell.css `.sb-shortcut.new-note`); no big button above.
    expect(items[0]).toContain('sb-shortcut new-note');
    expect(items[0]).toContain('data-command="note.new"');
    expect(html).not.toContain('btn primary new-note');
  });

  // Since T59 (D49) each notebook's section has its own heading and state (git-sources.test.ts);
  // a lone source in context has neither, and there are no personal notes.
  it('has no sync pill at its top, and no personal notes header (A933, T59)', () => {
    const html = setup().render('/');
    expect(html).not.toContain('sb-status');
    expect(html).not.toContain('sync-pill');
    expect(html).not.toContain('data-source="personal"');
    // The live region stays, outside the list (shown on the rail too).
    expect(html).toContain('data-testid="sync-alert"');
    expect(html.indexOf('data-testid="sync-alert"')).toBeLessThan(html.indexOf('class="sb-list"'));
  });

  it('has Settings and Feedback as named icons in its footer, Trash in the notebook’s ⋯ (A935, T52, T53, R2-21)', () => {
    const html = setup().render('/');
    const foot = between(html, 'class="sb-foot"', '</footer>');
    expect(foot).not.toContain('class="label"');
    const items = tagsWith(foot, 'aria-label=');
    expect(items.map((tag) => /aria-label="([^"]*)"/.exec(tag)?.[1])).toEqual([
      'Settings',
      'Send Feedback',
    ]);
    for (const tag of items) expect(tag).toContain('data-tip=');
    expect(foot).toContain('data-icon="gear"');
    // Send Feedback's own icon, not the comments' bubble (T62 item 7).
    expect(foot).toContain('data-icon="feedback"');
    expect(foot).not.toContain('data-icon="trash"');
    // Trash is in the notebook row's ⋯ (sidebar-t52.test.tsx opens it), not a button of its own.
    const bar = between(html, 'class="tree-actions row-end"', 'class="sync-dot');
    expect(tagsWith(bar, 'data-testid="sidebar-trash"')).toEqual([]);
    expect(tagsWith(bar, 'aria-label="More Notebook Actions"')).toHaveLength(1);
  });

  it('starts its head with Back and Forward, greyed out with nowhere to go (A943)', () => {
    const html = setup().render('/');
    const head = between(html, 'class="sb-head"', 'class="brand"');
    for (const id of ['app-back', 'app-forward']) {
      const [button] = tagsWith(head, `data-testid="${id}"`);
      expect(button, id).toBeDefined();
      expect(button).toContain('disabled=""');
    }
    expect(head).toMatch(/aria-label="Back"[^>]*data-tip="Back \(/);
    // One compact pair (T52): two halves with narrow chevrons.
    const pair = between(head, 'class="history-pair"', '</nav>');
    expect(tagsWith(pair, 'history-half')).toHaveLength(2);
    expect(pair).toContain('data-icon="navBack"');
    expect(pair).toContain('data-icon="navForward"');
    // Settings has them too, before "← Notes".
    const settings = setup().render('/settings/appearance');
    const bar = between(settings, 'class="settings-bar"', '</header>');
    expect(bar).toContain('data-testid="app-back"');
    expect(bar.indexOf('app-back')).toBeLessThan(bar.indexOf('Notes'));
  });

  it('answers the mouse back and forward buttons only (A943)', () => {
    expect(mouseStep(3)).toBe('back');
    expect(mouseStep(4)).toBe('forward');
    for (const button of [0, 1, 2]) expect(mouseStep(button)).toBeNull();
  });
});
