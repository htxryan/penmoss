/**
 * A Board's lanes and Cards' pictures (PEN-270): lanes in a Select's options' order with empty
 * ones and the None lane, what a lane's value sets, the settings as the file keeps them, and a
 * card's picture from a property (an attachment, a web address or a colour) or the first picture.
 */
import { type BaseView, type QueryResult, type Value } from '@penmoss/core/bases';
import { describe, expect, it } from 'vitest';
import {
  boardLanes,
  cardSizeOf,
  laneKind,
  laneValue,
  laneWidthOf,
  pictureOf,
  pictureShapeOf,
  pictureSourceOf,
} from '../../src/bases/layouts';

type Row = QueryResult['rows'][number];
const row = (id: string, values: Record<string, Value> = {}, more: object = {}): Row =>
  ({ id, file: { id, properties: {}, ...more }, values }) as unknown as Row;
const group = (key: string | null, ids: string[]) => ({
  key,
  label: key ?? '',
  rows: ids.map((id) => row(id)),
  summaries: {},
});
const result = (groups: ReturnType<typeof group>[]) => ({ groups }) as unknown as QueryResult;
const view = (more: Partial<BaseView> = {}): BaseView => ({
  id: 'v',
  type: 'kanban',
  name: 'Board',
  groupBy: { property: 'status', direction: 'ASC' },
  ...more,
});
const options = ['To Read', 'Reading', 'Finished'].map((value) => ({
  value,
  colour: 'slate' as const,
}));

describe('a Board’s lanes', () => {
  it('has every option as a lane in order, then other values, then the None lane', () => {
    const lanes = boardLanes(
      result([group('Finished', ['a']), group('Paused', ['b']), group(null, ['c'])]),
      view(),
      options,
    );
    expect(lanes.map((lane) => [lane.key, lane.rows.length])).toEqual([
      ['To Read', 0],
      ['Reading', 0],
      ['Finished', 1],
      ['Paused', 1],
      [null, 1],
    ]);
  });

  it('keeps an empty None lane unless the view hides it', () => {
    expect(boardLanes(result([group('Reading', ['a'])]), view()).map((l) => l.key)).toEqual([
      'Reading',
      null,
    ]);
    const hidden = view({ settings: { penmossNoneLane: false } });
    expect(boardLanes(result([group('Reading', ['a'])]), hidden).map((l) => l.key)).toEqual([
      'Reading',
    ]);
  });

  it('follows groupOrder when the file has one', () => {
    const ordered = view({ groupOrder: ['Finished', null] });
    const lanes = boardLanes(result([group('Finished', []), group(null, ['a'])]), ordered, options);
    expect(lanes.map((lane) => lane.key)).toEqual(['Finished', null]);
  });

  it('sets a property, moves a note to a folder, or stays put for a formula', () => {
    expect(laneKind('status')).toBe('property');
    expect(laneKind('note.status')).toBe('property');
    expect(laneKind('file.folder')).toBe('folder');
    expect(laneKind('formula.score')).toBe('fixed');
    expect(laneKind('file.ext')).toBe('fixed');
    expect(laneValue('Reading')).toBe('Reading');
    expect(laneValue(3)).toBe(3);
    expect(laneValue(null)).toBeNull();
    expect(laneValue(['a', 'b'])).toEqual(['a', 'b']);
  });

  it('reads its settings as the file keeps them', () => {
    expect(laneWidthOf(view())).toBe('medium');
    expect(laneWidthOf(view({ settings: { penmossLaneWidth: 'wide' } }))).toBe('wide');
    expect(cardSizeOf(view({ settings: { cardSize: 160 } }))).toBe('small');
    expect(cardSizeOf(view({ settings: { cardSize: 260 } }))).toBe('large');
    expect(cardSizeOf(view())).toBe('medium');
    expect(pictureShapeOf(view({ settings: { imageAspectRatio: 1 } }))).toBe('square');
    expect(pictureShapeOf(view({ settings: { imageAspectRatio: 0.67 } }))).toBe('landscape');
    expect(pictureShapeOf(view())).toBe('portrait');
  });
});

describe('a card’s picture', () => {
  it('comes from the view’s choice: none, the first picture, or a property', () => {
    expect(pictureSourceOf(view())).toEqual({ kind: 'none' });
    expect(pictureSourceOf(view({ settings: { penmossImage: 'first-picture' } }))).toEqual({
      kind: 'first',
    });
    expect(pictureSourceOf(view({ settings: { image: 'cover' } }))).toEqual({
      kind: 'property',
      id: 'cover',
    });
  });

  it('is an attachment, a web address, a wikilink to a picture, or a colour', () => {
    const first = { kind: 'first' } as const;
    const cover = { kind: 'property', id: 'cover' } as const;
    expect(pictureOf(row('a', {}, { picture: 'attachments/ab.png' }), first)).toEqual({
      kind: 'image',
      src: 'attachments/ab.png',
    });
    expect(pictureOf(row('a'), first)).toBeNull();
    const withCover = (value: string) =>
      pictureOf(row('a', {}, { properties: { cover: value } }), cover);
    expect(withCover('https://example.com/c.jpg')).toEqual({
      kind: 'image',
      src: 'https://example.com/c.jpg',
    });
    expect(withCover('![[covers/dune.jpg]]')).toEqual({ kind: 'image', src: 'covers/dune.jpg' });
    expect(withCover('#b8862b')).toEqual({ kind: 'colour', colour: '#b8862b' });
    expect(withCover('')).toBeNull();
  });
});
