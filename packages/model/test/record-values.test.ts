import * as Y from '@y/y';
import { describe, expect, it } from 'vitest';
import { initNote } from '../src/note';
import { setProperty } from '../src/properties';
import { needsValues, VALUES_VERSION, type NoteRecord } from '../src/record-types';
import { fillRecord, recordFromDoc, toMeta } from '../src/records';

function note(kind: 'note' | 'daily' = 'note'): Y.Doc {
  const doc = new Y.Doc();
  initNote(doc, { id: 'N', created: '2026-12-03T09:00:00+00:00', kind });
  return doc;
}

/** A record as a build before B5 stored it: no values, kind or version. */
function older(record: NoteRecord): NoteRecord {
  const copy: { -readonly [K in keyof NoteRecord]: NoteRecord[K] } = { ...record };
  delete copy.properties;
  delete copy.kind;
  delete copy.valuesVersion;
  return copy;
}

describe('records carry property values and the kind (B5)', () => {
  it('reads every property’s value, in order, and the kind', () => {
    const doc = note();
    setProperty(doc, 'status', 'Reading');
    setProperty(doc, 'rating', 4);
    setProperty(doc, 'genres', ['Sci-fi', 'Classic']);
    setProperty(doc, 'finished', null, null, 'date');
    const record = recordFromDoc('N', doc, { unsynced: false });
    expect(record.properties).toEqual({
      status: 'Reading',
      rating: 4,
      genres: ['Sci-fi', 'Classic'],
      finished: null,
    });
    expect(Object.keys(record.properties ?? {})).toEqual([
      'status',
      'rating',
      'genres',
      'finished',
    ]);
    expect(record.kind).toBe('note');
    expect(record.valuesVersion).toBe(VALUES_VERSION);
    const meta = toMeta(record);
    expect(meta.properties).toEqual(record.properties);
    expect(meta.kind).toBe('note');
    expect(meta.valuesVersion).toBe(VALUES_VERSION);
  });

  it('leaves properties out when there are none, but still records the kind', () => {
    const record = recordFromDoc('N', note('daily'), { unsynced: false });
    expect(record.properties).toBeUndefined();
    expect(record.kind).toBe('daily');
    expect(needsValues(record)).toBe(false);
  });

  it('a document with no kind reads as a note', () => {
    const record = recordFromDoc('N', new Y.Doc(), { unsynced: false });
    expect(record.kind).toBe('note');
  });

  it('fills an older record in once, from its document', () => {
    const doc = note();
    setProperty(doc, 'status', 'To Read');
    const stored = older(recordFromDoc('N', doc, { unsynced: true, updatedAt: 5 }));
    expect(needsValues(stored)).toBe(true);
    expect(toMeta(stored).kind).toBeUndefined();
    const filled = fillRecord(stored);
    expect(filled.properties).toEqual({ status: 'To Read' });
    expect(filled.kind).toBe('note');
    expect(needsValues(filled)).toBe(false);
    // Nothing else changes: the content, its time and its sync state stay as stored.
    expect(filled.update).toBe(stored.update);
    expect(filled.updatedAt).toBe(5);
    expect(filled.unsynced).toBe(true);
    expect(filled.rev).not.toBe(stored.rev);
  });
});
