import { describe, expect, it } from 'vitest';
import { ev } from './helpers';

describe('links', () => {
  it('a wikilink in a property is a link', () => {
    expect(ev('author')).toEqual({ kind: 'link', target: 'Frank Herbert' });
    expect(ev('author.toString()')).toBe('Frank Herbert');
  });

  it('asFile finds the file it points at', () => {
    expect(ev('link("[[Frank Herbert]]").asFile().name')).toBe('Frank Herbert.md');
    expect(ev('author.asFile().born')).toBe(1920);
    expect(ev('link("Unwritten").asFile()')).toBeNull();
  });

  it('linksTo says whether the file it points at links to another', () => {
    expect(ev('author.linksTo(file)')).toBe(true);
    expect(ev('author.linksTo(this)')).toBe(false);
    expect(ev('link("Unwritten").linksTo(file)')).toBe(false);
  });

  it('equals the file it points at, and this', () => {
    expect(ev('author == this')).toBe(true);
    expect(ev('author == link("Frank Herbert")')).toBe(true);
    expect(ev('author == "Frank Herbert"')).toBe(true);
    expect(ev('author != file')).toBe(true);
    expect(ev('[author].contains(this)')).toBe(true);
  });
});

describe('URLs', () => {
  it('an address in a property is a URL, with every text function', () => {
    expect(ev('site')).toEqual({ kind: 'url', href: 'https://example.com/dune' });
    expect(ev('site.contains("example")')).toBe(true);
    expect(ev('site.startsWith("https")')).toBe(true);
    expect(ev('site.length')).toBe(24);
    expect(ev('site.split("/")[2]')).toBe('example.com');
    expect(ev('site == "https://example.com/dune"')).toBe(true);
    expect(ev('site.toString()')).toBe('https://example.com/dune');
  });

  it('has no link functions', () => {
    expect(() => ev('site.asFile()')).toThrow(/A URL has no function called “asFile”/);
  });
});
