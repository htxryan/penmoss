import { describe, expect, it } from 'vitest';
import { date } from '../../../src/bases/expr';
import { ev, local, problem } from './helpers';

describe('files', () => {
  it('has its fields', () => {
    expect(ev('file.name')).toBe('Dune.md');
    expect(ev('file.basename')).toBe('Dune');
    expect(ev('file.path')).toBe('Reading/Sci-Fi/Dune.md');
    expect(ev('file.folder')).toBe('Reading/Sci-Fi');
    expect(ev('file.ext')).toBe('md');
    expect(ev('file.size')).toBe(1234);
    expect(ev('file.tags')).toEqual(['books', 'books/sci-fi', 'favourite']);
    expect(ev('file.links.length')).toBe(3);
    expect(ev('file.links[0]')).toEqual({ kind: 'link', target: 'People/Frank Herbert.md' });
    expect(ev('file.embeds.length')).toBe(1);
    expect(ev('file.backlinks[0].asFile()')).toBeNull();
    expect(ev('file.ctime')).toEqual(date(local(2026, 1, 15, 8)));
    expect(ev('file.mtime.day')).toBe(30);
    expect(ev('file.properties.rating')).toBe(4.5);
    expect(ev('file.properties.isEmpty()')).toBe(false);
    expect(ev('file.file.name')).toBe('Dune.md');
    expect(problem('file.colour').message).toBe(
      'A file has no field called “colour”.'.replace('A file', 'A file'),
    );
  });

  it('asLink links to it', () => {
    expect(ev('file.asLink()')).toEqual({ kind: 'link', target: 'Reading/Sci-Fi/Dune.md' });
    expect(ev('file.asLink("Dune")')).toEqual({
      kind: 'link',
      target: 'Reading/Sci-Fi/Dune.md',
      display: 'Dune',
    });
    expect(ev('file.asLink() == file')).toBe(true);
  });

  it('hasLink by file, link or name', () => {
    expect(ev('file.hasLink(this)')).toBe(true);
    expect(ev('file.hasLink("Frank Herbert")')).toBe(true);
    expect(ev('file.hasLink(link("Children of Dune"))')).toBe(true);
    expect(ev('file.hasLink("Unwritten")')).toBe(true);
    expect(ev('file.hasLink("Textbook")')).toBe(false);
    expect(ev('this.hasLink(file)')).toBe(true);
  });

  it('hasProperty', () => {
    expect(ev('file.hasProperty("rating")')).toBe(true);
    expect(ev('file.hasProperty("empty")')).toBe(true);
    expect(ev('file.hasProperty("colour")')).toBe(false);
  });

  it('hasTag, nested tags included', () => {
    expect(ev('file.hasTag("books")')).toBe(true);
    expect(ev('file.hasTag("tag1", "favourite")')).toBe(true);
    expect(ev('file.hasTag("#Books")')).toBe(true);
    expect(ev('file.hasTag("sci-fi")')).toBe(false);
    expect(ev('file.hasTag("book")')).toBe(false);
    expect(ev('file.hasTag("books/sci-fi")')).toBe(true);
  });

  it('inFolder, subfolders included', () => {
    expect(ev('file.inFolder("Reading")')).toBe(true);
    expect(ev('file.inFolder("Reading/Sci-Fi")')).toBe(true);
    expect(ev('file.inFolder("Reading/")')).toBe(true);
    expect(ev('file.inFolder("Read")')).toBe(false);
    expect(ev('file.inFolder("")')).toBe(true);
    expect(ev('this.inFolder("Reading")')).toBe(false);
  });
});
