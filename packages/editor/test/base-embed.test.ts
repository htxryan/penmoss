import type { BaseEmbed } from '@penmoss/core/bases';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { BaseEmbedAsk, BaseEmbedServices } from '../src/extensions/base-embed';
import { BLOCK_ITEMS, availableBlockItems } from '../src/extensions/block-items';
import { openEditor } from './support/editor';
import { fakeScreen } from './support/screen';

beforeEach(() => {
  fakeScreen();
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const settle = () => vi.advanceTimersByTimeAsync(400);

const ok = (view: string): BaseEmbed => ({
  kind: 'ok',
  baseId: 'b1',
  title: 'Books',
  views: [
    { id: 'v1', name: 'Table', type: 'table' },
    { id: 'v2', name: 'Reading List', type: 'list' },
  ],
  view:
    view === 'Reading List'
      ? { id: 'v2', name: 'Reading List', type: 'list', settings: { markers: 'number' } }
      : { id: 'v1', name: 'Table', type: 'table', settings: {} },
  stats: '2 Notes',
  columns: [
    { id: 'file.name', label: 'Name' },
    { id: 'note.status', label: 'Status' },
  ],
  rows: [
    {
      id: 'n1',
      title: 'Dune',
      cells: { 'file.name': 'Dune', 'note.status': 'Reading' },
      chips: { 'note.status': [{ value: 'Reading', colour: 'blue' }] },
    },
    { id: 'n2', title: 'Piranesi', cells: { 'file.name': 'Piranesi', 'note.status': '' } },
  ],
  groups: null,
  total: 120,
});

function fakeBases(answer: (ask: BaseEmbedAsk) => BaseEmbed = (ask) => ok(ask.view ?? 'Table')) {
  const asks: BaseEmbedAsk[] = [];
  const listeners = new Set<() => void>();
  const services: BaseEmbedServices & {
    asks: BaseEmbedAsk[];
    change(): void;
    opened: string[];
  } = {
    asks,
    opened: [],
    embed: (ask) => {
      asks.push(ask);
      return Promise.resolve(answer(ask));
    },
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    change: () => listeners.forEach((listener) => listener()),
    openBase: (id, view) => services.opened.push(`base:${id}:${view}`),
    openNote: (id) => services.opened.push(`note:${id}`),
    optionHex: () => '#336699',
  };
  return services;
}

const embedNode = (target: string, heading: string | null = null) => ({
  type: 'embed',
  attrs: { noteId: null, target, heading, alias: null },
});

describe('bases in notes (PEN-375)', () => {
  it('draws ![[Books.base]] as its first view, with chips, and opens rows and the base', async () => {
    const bases = fakeBases();
    const { editor } = openEditor([embedNode('Books.base')], { bases });
    await settle();
    const embed = editor.view.dom.querySelector<HTMLElement>('[data-testid="base-embed"]')!;
    expect(embed.dataset['state']).toBe('ok');
    expect(bases.asks[0]).toEqual({ target: 'Books.base', view: null });
    expect([...embed.querySelectorAll('th')].map((th) => th.textContent)).toEqual([
      'Name',
      'Status',
    ]);
    expect(embed.querySelector('.pm-bembed-chip')?.textContent).toBe('Reading');
    expect(embed.querySelector('.pm-bembed-foot')?.textContent).toBe(
      'Showing 2 of 120 · Open Base',
    );
    embed.querySelector<HTMLElement>('a[data-note-id="n1"]')!.click();
    embed.querySelector<HTMLElement>('.pm-embed-title')!.click();
    expect(bases.opened).toEqual(['note:n1', 'base:b1:v1']);
  });

  it('shows the view `#View` names, and a tab shows another without changing the note', async () => {
    const bases = fakeBases();
    const { editor } = openEditor([embedNode('Books.base', 'Reading List')], { bases });
    await settle();
    const embed = editor.view.dom.querySelector<HTMLElement>('[data-testid="base-embed"]')!;
    expect(embed.querySelector('ol.pm-bembed-list')).not.toBeNull();
    const before = JSON.stringify(editor.getJSON());
    [...embed.querySelectorAll<HTMLElement>('.pm-bembed-tab')]
      .find((tab) => tab.textContent === 'Table')!
      .click();
    await settle();
    expect(embed.querySelector('table')).not.toBeNull();
    expect(JSON.stringify(editor.getJSON())).toBe(before);
  });

  it('draws again when the notes change, and says when the base is missing', async () => {
    let missing = false;
    const bases = fakeBases((ask) =>
      missing ? { kind: 'missing', target: 'Books.base' } : ok(ask.view ?? 'Table'),
    );
    const { editor } = openEditor([embedNode('Books.base')], { bases });
    await settle();
    missing = true;
    bases.change();
    await settle();
    const embed = editor.view.dom.querySelector<HTMLElement>('[data-testid="base-embed"]')!;
    expect(embed.dataset['state']).toBe('missing');
    expect(embed.textContent).toContain('No base called “Books” in this notebook.');
  });

  it('previews a ```base block, and its toggle shows the YAML', async () => {
    const bases = fakeBases();
    const { editor } = openEditor(
      [
        {
          type: 'codeBlock',
          attrs: { language: 'base' },
          content: [{ type: 'text', text: 'views:\n  - type: table\n    name: Table' }],
        },
        // The caret goes to the end: in a paragraph, not the block (which would show its YAML).
        { type: 'paragraph' },
      ],
      { bases },
    );
    await settle();
    const block = editor.view.dom.querySelector<HTMLElement>('.pm-code-block')!;
    expect(block.dataset['mode']).toBe('preview');
    expect(bases.asks[0]).toEqual({ yaml: 'views:\n  - type: table\n    name: Table', view: null });
    const toggle = block.querySelector<HTMLButtonElement>('.pm-diagram-toggle')!;
    expect(toggle.textContent).toBe('Edit');
    toggle.click();
    expect(block.dataset['mode']).toBe('edit');
  });

  it('leaves bases as references and code without services', async () => {
    const { editor } = openEditor([embedNode('Books.base')]);
    await settle();
    expect(editor.view.dom.querySelector('[data-testid="base-embed"]')).toBeNull();
  });

  it('offers a Base block in the slash menu only where bases show', () => {
    const shown = (options: Parameters<typeof openEditor>[1]) =>
      availableBlockItems(openEditor([], options).editor, undefined, undefined, undefined).map(
        (item) => item.id,
      );
    expect(shown({ bases: fakeBases() })).toContain('base');
    expect(shown({})).not.toContain('base');
    expect(BLOCK_ITEMS.find((item) => item.id === 'base')!.label).toBe('Base');
  });
});
