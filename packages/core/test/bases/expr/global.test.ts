import { describe, expect, it } from 'vitest';
import { date, duration } from '../../../src/bases/expr';
import { NOW, ev, local, problem } from './helpers';

describe('global functions', () => {
  it('escapeHTML escapes what HTML reads', () => {
    expect(ev('escapeHTML("<b>Tom & \\"Jo\\"</b>")')).toBe(
      '&lt;b&gt;Tom &amp; &quot;Jo&quot;&lt;/b&gt;',
    );
  });

  it('date reads YYYY-MM-DD HH:mm:ss, and refuses what is not a date', () => {
    expect(ev('date("2025-01-01 12:00:00")')).toEqual(date(local(2025, 1, 1, 12)));
    expect(ev('date("2025-01-01")')).toEqual(date(local(2025, 1, 1), false));
    expect(problem('date("soon")')).toMatchObject({ at: '"soon"' });
  });

  it('duration reads a duration for arithmetic', () => {
    expect(ev('duration("1d")')).toEqual(duration(0, 86_400_000));
    expect(ev("now() + (duration('1d') * 2)")).toEqual(date(NOW + 2 * 86_400_000));
    expect(ev("duration('5h') * 2")).toEqual(duration(0, 10 * 3_600_000));
    expect(problem('duration("1 fortnight")').message).toMatch(/isn't a duration/);
  });

  it('file finds a file by path, link or file', () => {
    expect(ev('file("People/Frank Herbert.md").name')).toBe('Frank Herbert.md');
    expect(ev('file(link("[[Frank Herbert]]")).folder')).toBe('People');
    expect(ev('file(file).name')).toBe('Dune.md');
    expect(ev('file("Nowhere")')).toBeNull();
  });

  it('html, image and icon make display values', () => {
    expect(ev('html("<i>x</i>")')).toEqual({ kind: 'html', text: '<i>x</i>' });
    expect(ev('image(image-property)')).toEqual({ kind: 'image', text: 'covers/dune.jpg' });
    expect(ev('image("https://obsidian.md/images/obsidian-logo-gradient.svg")')).toEqual({
      kind: 'image',
      text: 'https://obsidian.md/images/obsidian-logo-gradient.svg',
    });
    expect(ev('icon("arrow-right")')).toEqual({ kind: 'icon', text: 'arrow-right' });
  });

  it('if gives its second or third argument, and works out only that one', () => {
    expect(ev('if(finished, "Modified", "Unmodified")')).toBe('Unmodified');
    expect(ev('if(rating, rating.toFixed(2) + " stars")')).toBe('4.50 stars');
    expect(ev('if(empty, "x")')).toBeNull();
    expect(ev('if(true, 1, nope())')).toBe(1);
    expect(problem('if(true)').message).toMatch(/2 or 3/);
  });

  it('link makes a link, or a URL from an address, with what it shows', () => {
    expect(ev('link("filename")')).toEqual({ kind: 'link', target: 'filename' });
    expect(ev('link("filename", "display")')).toEqual({
      kind: 'link',
      target: 'filename',
      display: 'display',
    });
    expect(ev('link("filename", icon("plus"))')).toEqual({
      kind: 'link',
      target: 'filename',
      display: { kind: 'icon', text: 'plus' },
    });
    expect(ev('link(file.ctime.date().toString())')).toEqual({
      kind: 'link',
      target: '2026-01-15',
    });
    expect(ev('link("https://obsidian.md", "Obsidian")')).toEqual({
      kind: 'url',
      href: 'https://obsidian.md',
      display: 'Obsidian',
    });
    expect(ev('link("[[Dune|The Book]]")')).toEqual({
      kind: 'link',
      target: 'Dune',
      display: 'The Book',
    });
    expect(ev('link(this)')).toEqual({ kind: 'link', target: 'People/Frank Herbert.md' });
  });

  it('list wraps one value and keeps a list', () => {
    expect(ev('list("value")')).toEqual(['value']);
    expect(ev('list(genres)')).toEqual(['Fiction', 'Climate']);
    expect(ev('list(empty)')).toEqual([]);
  });

  it('max and min take numbers, and lists of them', () => {
    expect(ev('max(1, 5, 3)')).toBe(5);
    expect(ev('min(1, 5, 3)')).toBe(1);
    expect(ev('max([2, 9], 4)')).toBe(9);
    expect(ev('min(empty)')).toBeNull();
    expect(problem('max(1, "a")').at).toBe('"a"');
  });

  it('now is the moment and today its midnight', () => {
    expect(ev('now()')).toEqual(date(NOW));
    expect(ev('today()')).toEqual(date(local(2026, 12, 3), false));
    expect(ev('now().hour')).toBe(9);
  });

  it('number converts', () => {
    expect(ev('number("3.4")')).toBe(3.4);
    expect(ev('number(true)')).toBe(1);
    expect(ev('number(false)')).toBe(0);
    expect(ev('number(date("2026-12-03"))')).toBe(local(2026, 12, 3));
    expect(ev('number(duration("1s"))')).toBe(1000);
    expect(problem('number("abc")').message).toMatch(/isn't a number/);
    expect(problem('number(genres)').message).toMatch(/can't make a number/);
  });

  it('random is between 0 and 1', () => {
    const n = ev('random()') as number;
    expect(n).toBeGreaterThanOrEqual(0);
    expect(n).toBeLessThan(1);
  });

  it('refuses a function that is not one, and the wrong number of arguments', () => {
    expect(problem('nope(1)')).toEqual({
      message: 'There’s no function called “nope”.'.replace('’', "'"),
      at: 'nope',
    });
    expect(problem('constructor(1)').message).toMatch(/no function/);
    expect(problem('now(1)').message).toBe('now() takes 0 arguments, not 1.');
  });
});
