import {
  createFrontmatter,
  parseFrontmatter,
  readFrontmatterProperties,
  serializeFrontmatter,
} from '@penmoss/core';
import * as Y from '@y/y';
import { describe, expect, it } from 'vitest';
import { noteTextHash } from '../src/description';
import { applyPlan, baseConflict, planCreate, planEdit } from '../src/edit-engine';
import { restoreContent } from '../src/history';
import { readNoteState, renderNote } from '../src/markdown';
import { initNote } from '../src/note';
import {
  propertyProblem,
  readProperties,
  readProperty,
  removeProperty,
  renameProperty,
  replaceProperties,
  setProperty,
} from '../src/properties';
import { propertyTypesOf } from '../src/properties';
import { copyNote, recordFromDoc, toMeta } from '../src/records';

const resolver = { resolve: () => null, linkText: () => null, title: () => null };

function note(title = 'Overstory'): Y.Doc {
  const doc = new Y.Doc();
  initNote(doc, { id: '01NOTE', created: '2026-12-02T09:00:00Z', kind: 'note' }, title);
  return doc;
}

function sync(a: Y.Doc, b: Y.Doc): void {
  Y.applyUpdate(b, Y.encodeStateAsUpdate(a, Y.encodeStateVector(b)));
  Y.applyUpdate(a, Y.encodeStateAsUpdate(b, Y.encodeStateVector(a)));
}

function fork(doc: Y.Doc): Y.Doc {
  const other = new Y.Doc();
  Y.applyUpdate(other, Y.encodeStateAsUpdate(doc));
  return other;
}

describe('a note’s properties (PEN-208)', () => {
  it('keeps them in the order they were set; a changed one keeps its place', () => {
    const doc = note();
    setProperty(doc, 'author', 'Richard Powers');
    setProperty(doc, 'rating', 4.5);
    setProperty(doc, 'lent', false);
    setProperty(doc, 'author', 'R. Powers');
    expect(readProperties(doc)).toEqual([
      { name: 'author', value: 'R. Powers' },
      { name: 'rating', value: 4.5 },
      { name: 'lent', value: false },
    ]);
  });

  it('merges two writers per property; on one property the last writer wins', () => {
    const a = note();
    setProperty(a, 'status', 'reading');
    const b = fork(a);
    setProperty(a, 'rating', 5);
    setProperty(b, 'genre', ['fiction', 'trees']);
    sync(a, b);
    expect(readProperties(a)).toEqual(readProperties(b));
    expect(
      readProperties(a)
        .map((p) => p.name)
        .sort(),
    ).toEqual(['genre', 'rating', 'status']);

    setProperty(a, 'status', 'finished');
    setProperty(b, 'status', 'abandoned');
    sync(a, b);
    expect(readProperty(a, 'status')).toBe(readProperty(b, 'status'));
  });

  it('renames one in its place, refusing a name already taken or one of Penmoss’s own', () => {
    const doc = note();
    setProperty(doc, 'a', 1);
    setProperty(doc, 'b', 2);
    setProperty(doc, 'c', 3);
    expect(renameProperty(doc, 'b', 'beta')).toBe(true);
    expect(readProperties(doc).map((p) => p.name)).toEqual(['a', 'beta', 'c']);
    expect(renameProperty(doc, 'a', 'c')).toBe(false);
    expect(renameProperty(doc, 'a', 'created')).toBe(false);
    removeProperty(doc, 'beta');
    expect(readProperties(doc).map((p) => p.name)).toEqual(['a', 'c']);
  });

  it('refuses Penmoss’s own names, slashes, huge values and the 101st property', () => {
    const doc = note();
    expect(setProperty(doc, 'title', 'x')).toBe(false);
    expect(setProperty(doc, 'Tags', 'x')).toBe(false);
    expect(setProperty(doc, 'a/b', 'x')).toBe(false);
    expect(setProperty(doc, 'big', 'x'.repeat(5000))).toBe(false);
    for (let i = 0; i < 100; i++) expect(setProperty(doc, `p${i}`, i)).toBe(true);
    expect(propertyProblem(doc, 'one-more', 1)).toMatch(/at most 100/);
    expect(setProperty(doc, 'p5', 'changed')).toBe(true);
  });

  it('replaces them all in a given order, writing only what changed', () => {
    const doc = note();
    setProperty(doc, 'old', 'gone');
    setProperty(doc, 'kept', 1);
    const refused = replaceProperties(doc, [
      { name: 'first', value: 'x' },
      { name: 'kept', value: 1 },
      { name: 'id', value: 'nope' },
    ]);
    expect(refused).toEqual(['id']);
    expect(readProperties(doc)).toEqual([
      { name: 'first', value: 'x' },
      { name: 'kept', value: 1 },
    ]);
  });

  it('writes them in the file after Penmoss’s keys, every type round-tripping', () => {
    const doc = note();
    const values = [
      { name: 'author', value: 'Richard Powers' },
      { name: 'rating', value: 4.5 },
      { name: 'lent', value: false },
      { name: 'finished', value: '2026-11-28' },
      { name: 'started', value: '2026-11-01T09:30' },
      { name: 'aliases', value: ['Overstory', 'The Overstory'] },
      { name: 'status', value: null },
      { name: 'source', value: { shop: 'Daunt', price: 10.99 } },
      { name: 'quoted', value: 'true' },
    ] as const;
    for (const { name, value } of values) setProperty(doc, name, value);
    const markdown = renderNote(readNoteState(doc), '01NOTE', 0).markdown;
    const yaml = markdown.split('---\n')[1]!;
    expect(yaml.split('\n').slice(0, 3)).toEqual([
      'id: 01NOTE',
      'title: Overstory',
      'created: 2026-12-02T09:00:00Z',
    ]);
    expect(yaml).toContain('aliases: [Overstory, The Overstory]\n');
    expect(yaml).toContain('status:');
    expect(yaml).toContain('quoted: "true"\n');
    expect(readFrontmatterProperties(parseFrontmatter(yaml))).toEqual(values);
  });

  it('travel with a copy, and a restored version brings them back', () => {
    const doc = note();
    setProperty(doc, 'status', 'reading');
    const copy = copyNote(Y.encodeStateAsUpdate(doc), { title: 'Copy', tags: false });
    const copied = new Y.Doc();
    Y.applyUpdate(copied, copy.update);
    expect(readProperties(copied)).toEqual([{ name: 'status', value: 'reading' }]);

    const version = fork(doc);
    setProperty(doc, 'status', 'finished');
    setProperty(doc, 'rating', 5);
    expect(restoreContent(doc, version)).toBe(true);
    expect(readProperties(doc)).toEqual([{ name: 'status', value: 'reading' }]);
  });

  it('count towards the AI stamp only when the note has some', () => {
    const doc = note();
    const before = noteTextHash(doc);
    setProperty(doc, 'status', 'reading');
    const withOne = noteTextHash(doc);
    expect(withOne).not.toBe(before);
    removeProperty(doc, 'status');
    expect(noteTextHash(doc)).toBe(before);
  });
});

describe('agents set properties (PEN-208)', () => {
  it('create takes frontmatter properties and an object of them, refusing Penmoss’s own fields', () => {
    const made = planCreate(
      {
        markdown: '---\ntitle: Overstory\nstatus: reading\nrating: 4\n---\nRead it.\n',
        tags: [],
        properties: { rating: 5, lent: true },
      },
      resolver,
    );
    expect(made.ok && made.properties).toEqual([
      { name: 'status', value: 'reading' },
      { name: 'rating', value: 5 },
      { name: 'lent', value: true },
    ]);
    const refused = planCreate(
      { markdown: '---\nid: X\ncreated: 2020-01-01\n---\n', tags: [] },
      resolver,
    );
    expect(refused.ok).toBe(false);
    if (!refused.ok) expect(refused.code).toBe('unknown_properties');
  });

  it('set_properties sets, changes and removes them, and a stale base is a conflict', () => {
    const doc = note();
    setProperty(doc, 'status', 'reading');
    setProperty(doc, 'gone', 1);
    const base = fork(doc);
    const op = {
      op: 'properties',
      properties: { status: 'finished', rating: 5, gone: null },
    } as const;
    const plan = planEdit(doc, op, resolver);
    expect(plan.ok).toBe(true);
    if (plan.ok) doc.transact(() => applyPlan(doc, plan));
    expect(readProperties(doc)).toEqual([
      { name: 'status', value: 'finished' },
      { name: 'rating', value: 5 },
    ]);
    expect(baseConflict(base, doc, op, resolver)).not.toBeNull();
    expect(baseConflict(fork(doc), doc, op, resolver)).toBeNull();
    const bad = planEdit(doc, { op: 'properties', properties: { 'a/b': 1 } }, resolver);
    expect(bad.ok).toBe(false);
  });

  it('createFrontmatter puts properties after the known keys and never over them', () => {
    const fm = createFrontmatter({ id: 'X', title: 'T' }, [
      { name: 'title', value: 'not this' },
      { name: 'status', value: 'ok' },
    ]);
    expect(serializeFrontmatter(fm)).toBe('id: X\ntitle: T\nstatus: ok\n');
  });

  it('an empty property keeps the type it was given, until it is filled in (PEN-208 T2)', () => {
    const doc = note();
    setProperty(doc, 'rating', null, null, 'number');
    setProperty(doc, 'note', null, null, 'text');
    expect(readProperties(doc)).toEqual([
      { name: 'rating', value: null, type: 'number' },
      { name: 'note', value: null },
    ]);
    // Emptied again without a type: still a Number. Filled in: its value says what it is.
    setProperty(doc, 'rating', null);
    expect(readProperties(doc)[0]).toEqual({ name: 'rating', value: null, type: 'number' });
    setProperty(doc, 'rating', 4);
    expect(readProperties(doc)[0]).toEqual({ name: 'rating', value: 4 });
    setProperty(doc, 'rating', null, null, 'date');
    renameProperty(doc, 'rating', 'due');
    expect(propertyTypesOf(doc)).toEqual({ due: 'date', note: 'text' });
    // The file has it empty either way.
    expect(renderNote(readNoteState(doc), '01NOTE', 0).markdown).toMatch(/\ndue:\s*\nnote:\s*\n/);
  });

  it('records and the list carry each property’s name and type for Add Property…', () => {
    const doc = note();
    expect(recordFromDoc('N', doc, { unsynced: false }).propertyTypes).toBeUndefined();
    setProperty(doc, 'shelves', ['fiction']);
    setProperty(doc, 'rating', null, null, 'number');
    const record = recordFromDoc('N', doc, { unsynced: false });
    expect(record.propertyTypes).toEqual({ shelves: 'list', rating: 'number' });
    expect(toMeta(record).propertyTypes).toEqual({ shelves: 'list', rating: 'number' });
  });
});
