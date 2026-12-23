import { describe, expect, it } from 'vitest';
import { type BaseNote, baseFilesOf } from '../../src/bases';

const link = (noteId: string | null, target: string, embed = false) => ({
  noteId,
  target,
  heading: null,
  alias: null,
  embed,
  context: [],
});

const note = (over: Partial<BaseNote> & Pick<BaseNote, 'id' | 'title'>): BaseNote => ({
  folderPath: '',
  createdAt: 1,
  updatedAt: 2,
  size: 10,
  tags: [],
  ...over,
});

describe('a base’s files', () => {
  it('names each note by its rendered path, or its title before one', () => {
    const [dune, untitled, rendered, suffixed] = baseFilesOf([
      note({ id: 'a', title: 'Dune: Book 1', folderPath: 'Reading/Sci-Fi', tags: ['#books'] }),
      note({ id: 'b', title: '  ' }),
      note({ id: 'c', title: 'Old', folderPath: 'Archive', path: 'Archive/Old (2).md' }),
      // A folder whose directory on disk has an id suffix: the folder as Penmoss shows it (#346).
      note({
        id: 'd',
        title: 'Plan',
        folderPath: 'Projects/Plan',
        path: 'Projects (5CY3Z8W171AF1)/Plan/Plan.md',
      }),
    ]);
    expect(dune).toMatchObject({
      name: 'Dune Book 1.md',
      path: 'Reading/Sci-Fi/Dune Book 1.md',
      folder: 'Reading/Sci-Fi',
      ext: 'md',
      tags: ['books'],
      ctime: 1,
      mtime: 2,
      size: 10,
    });
    expect(untitled).toMatchObject({ name: 'Untitled.md', folder: '' });
    expect(rendered).toMatchObject({ name: 'Old (2).md', folder: 'Archive' });
    expect(suffixed).toMatchObject({ path: 'Projects/Plan/Plan.md', folder: 'Projects/Plan' });
  });

  it('resolves links to paths, keeps unresolved targets, and works out backlinks', () => {
    const files = baseFilesOf([
      note({
        id: 'a',
        title: 'A',
        links: [link('b', 'B'), link(null, 'Nowhere'), link('b', 'B'), link('c', 'pic.png', true)],
      }),
      note({ id: 'b', title: 'B', folderPath: 'F', links: [link('a', 'A'), link('b', 'B')] }),
      note({ id: 'c', title: 'Base', kind: 'base' }),
    ]);
    expect(files.map((f) => f.id)).toEqual(['a', 'b']);
    expect(files[0]!.links).toEqual(['F/B.md', 'Nowhere']);
    expect(files[0]!.embeds).toEqual(['pic.png']);
    expect(files[0]!.backlinks).toEqual(['F/B.md']);
    expect(files[1]!.backlinks).toEqual(['A.md']);
  });

  it('dates a daily or weekly note by its own day in this device’s zone', () => {
    const zone = process.env.TZ;
    try {
      for (const here of ['America/Chicago', 'UTC', 'Asia/Tokyo']) {
        process.env.TZ = here;
        const day = Date.UTC(2026, 11, 23);
        const [daily, weekly, plain] = baseFilesOf([
          note({ id: 'a', title: '2026-12-23', kind: 'daily', createdAt: day }),
          note({ id: 'b', title: '2026-W52', kind: 'weekly', createdAt: Date.UTC(2026, 11, 21) }),
          note({ id: 'c', title: 'Made at midnight UTC', kind: 'note', createdAt: day }),
        ]);
        expect(daily!.ctime).toBe(new Date(2026, 11, 23).getTime());
        expect(weekly!.ctime).toBe(new Date(2026, 11, 21).getTime());
        expect(plain!.ctime).toBe(day);
      }
    } finally {
      if (zone === undefined) delete process.env.TZ;
      else process.env.TZ = zone;
    }
  });
});
