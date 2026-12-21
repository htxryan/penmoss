/**
 * Plugins' suggesters in a note (Plugin API 2, PEN-367) and Zoom In on a list item (PEN-361).
 */
import { parseMarkdown } from '@penmoss/core';
import { describe, expect, it, vi } from 'vitest';
import { loadCodec } from '../src/clipboard/markdown';
import type { EditorSuggester, PluginEditorServices } from '../src/extensions/plugin-suggest';
import { caretItem, zoomedItem } from '../src/extensions/list-zoom';
import { markdownOf } from './support/clipboard';
import { openEditor, paragraph, type } from './support/editor';
import { TextSelection } from '@tiptap/pm/state';

function services(suggesters: EditorSuggester[]): PluginEditorServices {
  return { suggesters: () => suggesters, subscribe: () => () => undefined };
}

const datesSuggest = vi.fn((query: string) =>
  Promise.resolve(
    'tomorrow'.startsWith(query.toLowerCase())
      ? [{ title: 'Tomorrow', detail: 'Fri 18 Dec 2026', insert: '[[2026-12-18]]' }]
      : [],
  ),
);
const dates: EditorSuggester = {
  key: 'app.penmoss.dates/dates',
  title: 'Dates',
  trigger: '@',
  suggest: datesSuggest,
};

const menu = (view: { dom: HTMLElement }) =>
  view.dom.ownerDocument.querySelector<HTMLElement>('[data-testid="plugin-suggest-menu"]');

describe('plugin suggesters', () => {
  it('asks the plugin for what follows the trigger and inserts its markdown', async () => {
    await loadCodec();
    const collab = openEditor([paragraph('Call ')], {
      plugins: services([dates]),
      links: {
        title: () => null,
        search: () => [],
        resolve: (title) => (title === '2026-12-18' ? 'DAILY' : null),
        create: () => null,
        open: () => undefined,
        subscribe: () => () => undefined,
      },
    });
    const view = collab.editor.view;
    view.dispatch(view.state.tr.setSelection(TextSelection.atEnd(view.state.doc)));
    type(view, '@tom');
    await vi.waitFor(() => expect(menu(view)?.textContent).toContain('Tomorrow'));
    expect(datesSuggest).toHaveBeenLastCalledWith('tom');
    view.dom.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    await vi.waitFor(() => expect(markdownOf(collab)).toBe('Call [[2026-12-18]]\n'));
    let noteId: unknown = null;
    collab.editor.state.doc.descendants((node) => {
      if (node.type.name === 'wikilink') noteId = node.attrs['noteId'];
    });
    expect(noteId).toBe('DAILY');
  });

  it('never opens inside a word, so an email address stays text', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      const suggest = vi.fn(() => Promise.resolve([{ title: 'Today', insert: 'x' }]));
      const collab = openEditor([paragraph('')], {
        plugins: services([{ ...dates, suggest }]),
      });
      type(collab.editor.view, 'name@example');
      await vi.advanceTimersByTimeAsync(50);
      expect(suggest).not.toHaveBeenCalled();
      expect(menu(collab.editor.view)).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it('does nothing for a trigger no plugin that is on uses', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      const suggest = vi.fn(() => Promise.resolve([{ title: 'Today', insert: 'x' }]));
      const collab = openEditor([paragraph('')], { plugins: services([]) });
      type(collab.editor.view, '@to');
      await vi.advanceTimersByTimeAsync(50);
      expect(suggest).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('list zoom', () => {
  it('shows only the zoomed item and its children, and Zoom Out shows it all', () => {
    const parsed = parseMarkdown(
      'Intro\n\n- Groceries\n  - Apples\n- Garden\n  - Roses\n',
    ) as unknown as {
      doc: { toJSON(): { content: [] } };
    };
    const collab = openEditor(parsed.doc.toJSON().content);
    const view = collab.editor.view;
    let at = -1;
    view.state.doc.descendants((node, pos) => {
      if (node.isText && node.text === 'Garden') at = pos;
    });
    view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, at + 1)));
    const item = caretItem(view.state);
    expect(item).not.toBeNull();
    expect(collab.editor.commands.zoomIntoItem()).toBe(true);
    expect(zoomedItem(view.state)).toBe(item);
    const hidden = [...view.dom.querySelectorAll('.pm-zoom-hidden')].map((el) => el.textContent);
    expect(hidden.join('|')).toContain('Intro');
    expect(hidden.join('|')).toContain('Groceries');
    expect(hidden.join('|')).not.toContain('Roses');
    expect(view.dom.querySelector('[data-testid="zoom-crumb"]')?.textContent).toContain('Garden');
    // Typing still edits the note.
    type(view, '!');
    expect(view.state.doc.textContent).toContain('G!arden');
    collab.editor.commands.zoomOut();
    expect(zoomedItem(view.state)).toBeNull();
    expect(view.dom.querySelectorAll('.pm-zoom-hidden')).toHaveLength(0);
  });
});
