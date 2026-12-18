/**
 * `.base` files as Obsidian writes them (PEN-268): the view keys its documentation doesn't name
 * (sort, column widths, row height, the Cards picture and size, a plugin view's own keys) survive
 * a read and a write, and a file in Obsidian's own order and style comes back byte for byte.
 *
 * The fixtures take their keys, order and style from `.base` files Obsidian 1.14 wrote in
 * published vaults (a kanban view needs 1.14), with our own content. `list.base` is the file
 * Obsidian 1.15.1 wrote itself, in a vault made in the test VM (Ryan's B8): two List views set
 * through its Configure View (markers, Indent Properties, Property Separator) beside a Kanban.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { indentsProperties, listMarkersOf, listSeparatorOf } from '../../src/bases/layouts';
import { baseYaml, parseBaseYaml } from '../../src/bases/yaml';

const read = (name: string) =>
  readFileSync(join(import.meta.dirname, '..', 'fixtures', 'bases', name), 'utf8');

function parse(text: string) {
  let n = 0;
  return parseBaseYaml(text, () => `v${++n}`);
}

describe('.base files Obsidian wrote', () => {
  for (const name of ['table.base', 'cards.base', 'kanban.base', 'list.base']) {
    it(`${name} comes back byte for byte`, () => {
      const text = read(name);
      const parsed = parse(text);
      expect(parsed.problems).toEqual([]);
      expect(baseYaml(parsed.definition)).toBe(text);
    });
  }

  it('reads a List’s markers, indent and separator as Obsidian 1.15 writes them (B8)', () => {
    const { definition } = parse(read('list.base'));
    const [, numbered, board, plain] = definition.views;
    expect([numbered!.type, board!.type, plain!.type]).toEqual(['list', 'kanban', 'list']);
    expect([
      listMarkersOf(numbered!),
      indentsProperties(numbered!),
      listSeparatorOf(numbered!),
    ]).toEqual(['number', false, ' · ']);
    expect([listMarkersOf(plain!), indentsProperties(plain!), listSeparatorOf(plain!)]).toEqual([
      'none',
      true,
      ', ',
    ]);
  });

  it('keeps a Table’s sorts, column widths and row height', () => {
    const { definition } = parse(read('table.base'));
    const [all, toRead] = definition.views;
    expect(all!.sort).toEqual([
      { property: 'rating', direction: 'DESC' },
      { property: 'file.name', direction: 'ASC' },
    ]);
    expect(all!.settings).toEqual({
      columnSize: { 'file.name': 250, 'note.status': 120, 'formula.recommend': 140 },
      rowHeight: 'medium',
    });
    // In the order the file had them.
    expect(Object.keys(toRead!.settings!)).toEqual(['rowHeight', 'columnSize']);
    expect(definition.summaries).toEqual({ customAverage: 'values.mean().round(3)' });
    expect(all!.summaries).toEqual({ rating: 'customAverage', status: 'Unique' });
  });

  it('keeps the Cards settings, an empty order and an empty fit', () => {
    const { definition } = parse(read('cards.base'));
    expect(definition.views[0]!.settings).toEqual({
      image: 'note.cover',
      imageFit: 'contain',
      imageAspectRatio: 0.75,
      cardSize: 230,
    });
    expect(definition.views[1]!.order).toEqual([]);
    expect(definition.views[1]!.settings).toEqual({
      image: 'file.file',
      imageFit: '',
      cardSize: 70,
    });
  });

  it('keeps a Board’s lanes, the None lane included', () => {
    const { definition } = parse(read('kanban.base'));
    expect(definition.views[0]!.groupOrder).toEqual(['Planned', 'In Progress', 'Done', null]);
    expect(definition.views[1]!.groupBy).toEqual({ property: 'owner', direction: 'DESC' });
    expect(definition.views[1]!.groupOrder).toBeUndefined();
  });

  it('keeps views it can’t show, their keys, and keys it doesn’t know', () => {
    const text = read('other-views.base');
    const { definition, problems } = parse(text);
    expect(problems).toEqual([]);
    expect(definition.views.map((v) => v.type)).toEqual(['map', 'summary-only']);
    expect(definition.views[0]!.settings).toEqual({ mapCenter: [51.5, -0.12], mapZoom: 9 });
    expect(definition.extra).toEqual({ pluginSetting: { enabled: true } });
    // Written back in Obsidian's order: the same settings, read again.
    const again = parse(baseYaml(definition));
    expect(again.problems).toEqual([]);
    expect(again.definition).toEqual(definition);
  });

  it('reads `filters: {}` as no filter', () => {
    const { definition, problems } = parse(read('empty-filter.base'));
    expect(problems).toEqual([]);
    expect(definition.filters).toBeUndefined();
    expect(baseYaml(definition)).toBe('views:\n  - type: table\n    name: Table\n    order: []\n');
  });
});
