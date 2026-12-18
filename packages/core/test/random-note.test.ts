import { describe, expect, it } from 'vitest';
import { folderAndBelow, hasTagOrBelow, pickRandomNote } from '../src/random-note';

const notes = [
  { id: 'a', folderId: 'W', tags: ['work'] },
  { id: 'b', folderId: 'M', tags: ['work/meetings'] },
  { id: 'c', folderId: null, tags: [] },
];
const folders = [
  { id: 'W', parentId: null },
  { id: 'M', parentId: 'W' },
  { id: 'X', parentId: null },
];

describe('Open Random Note (PEN-373)', () => {
  it('picks from every note by the random number', () => {
    expect(pickRandomNote(notes, {}, () => 0)).toBe('a');
    expect(pickRandomNote(notes, {}, () => 0.99)).toBe('c');
  });

  it('never picks the open note while there is another, but does when it is the only one', () => {
    expect(pickRandomNote(notes, { except: 'a' }, () => 0)).toBe('b');
    expect(pickRandomNote([notes[0]!], { except: 'a' }, () => 0)).toBe('a');
  });

  it('keeps to a folder and its subfolders, and to a tag and those under it', () => {
    const inWork = folderAndBelow('W', folders);
    expect([...inWork].sort()).toEqual(['M', 'W']);
    expect(pickRandomNote(notes, { folders: inWork }, () => 0.99)).toBe('b');
    expect(pickRandomNote(notes, { tag: '#Work' }, () => 0.99)).toBe('b');
    expect(pickRandomNote(notes, { folders: folderAndBelow('X', folders) })).toBeNull();
    expect(hasTagOrBelow(['workshop'], 'work')).toBe(false);
  });
});
