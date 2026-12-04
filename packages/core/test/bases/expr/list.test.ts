import { describe, expect, it } from 'vitest';
import { ev, problem } from './helpers';

describe('lists', () => {
  it('length and index', () => {
    expect(ev('genres.length')).toBe(2);
    expect(ev('genres[0]')).toBe('Fiction');
    expect(ev('genres[5]')).toBeNull();
    expect(ev('genres[-1]')).toBeNull();
    expect(problem('genres["a"]').message).toMatch(/whole number/);
  });

  it('contains, containsAll and containsAny, by value', () => {
    expect(ev('[1,2,3].contains(2)')).toBe(true);
    expect(ev('[1,2,3].containsAll(2,3)')).toBe(true);
    expect(ev('[1,2,3].containsAll(2,4)')).toBe(false);
    expect(ev('[1,2,3].containsAny(3,4)')).toBe(true);
    expect(ev('[1,2,3].containsAny(4,5)')).toBe(false);
    expect(ev('genres.contains("Fiction")')).toBe(true);
    expect(ev('[[1],[2]].contains([2])')).toBe(true);
    expect(ev('file.links.contains(this)')).toBe(true);
  });

  it('filter, with value and index', () => {
    expect(ev('[1,2,3,4].filter(value > 2)')).toEqual([3, 4]);
    expect(ev('["a","b","c"].filter(index != 1)')).toEqual(['a', 'c']);
  });

  it('map, with value and index', () => {
    expect(ev('[1,2,3,4].map(value + 1)')).toEqual([2, 3, 4, 5]);
    expect(ev('["a","b"].map(value + index)')).toEqual(['a0', 'b1']);
    expect(ev('[[1,2],[3]].map(value.map(value * 10))')).toEqual([[10, 20], [30]]);
  });

  it('reduce, with value, index and acc', () => {
    expect(ev('[1,2,3].reduce(acc + value, 0)')).toBe(6);
    expect(ev('[5,6].reduce(acc + index, 0)')).toBe(1);
    const max =
      'values.filter(value.isType("number")).reduce(if(acc == null || value > acc, value, acc), null)';
    expect(ev(max, { vars: { values: [3, 'x', 9, null, 4] } })).toBe(9);
    expect(ev(max, { vars: { values: ['x'] } })).toBeNull();
  });

  it('a variable of filter, map or reduce hides a property of the same name, only inside', () => {
    const file = { ...noteWith({ value: 'mine' }) };
    expect(ev('[1].map(value)', { file })).toEqual([1]);
    expect(ev('value', { file })).toBe('mine');
  });

  it('flat, isEmpty, join', () => {
    expect(ev('[1,[2,3]].flat()')).toEqual([1, 2, 3]);
    expect(ev('[1,2,3].isEmpty()')).toBe(false);
    expect(ev('[].isEmpty()')).toBe(true);
    expect(ev('[1,2,3].join(",")')).toBe('1,2,3');
    expect(ev('genres.join(" · ")')).toBe('Fiction · Climate');
    expect(ev('[1,2].join()')).toBe('1,2');
  });

  it('reverse, slice, sort, unique', () => {
    expect(ev('[1,2,3].reverse()')).toEqual([3, 2, 1]);
    expect(ev('[1,2,3,4].slice(1,3)')).toEqual([2, 3]);
    expect(ev('[1,2,3,4].slice(2)')).toEqual([3, 4]);
    expect(ev('[3, 1, 2].sort()')).toEqual([1, 2, 3]);
    expect(ev('["c", "a", "b"].sort()')).toEqual(['a', 'b', 'c']);
    expect(ev('[10, 9, 100].sort()')).toEqual([9, 10, 100]);
    expect(ev('[1,2,2,3].unique()')).toEqual([1, 2, 3]);
  });

  it('mean of its numbers', () => {
    expect(ev('[1,2,3,4].mean()')).toBe(2.5);
    expect(ev('values.mean().round(3)', { vars: { values: [1, 2, 2] } })).toBe(1.667);
    expect(ev('[].mean()')).toBeNull();
  });

  it('lists join with +, and compare by value', () => {
    expect(ev('[1] + [2]')).toEqual([1, 2]);
    expect(ev('genres == ["Fiction", "Climate"]')).toBe(true);
    expect(ev('genres != ["Climate"]')).toBe(true);
  });

  it('refuses a wrong number of arguments', () => {
    expect(problem('[1].filter()').message).toBe('filter() takes 1 argument, not 0.');
    expect(problem('[1].reduce(acc)').message).toBe('reduce() takes 2 arguments, not 1.');
    expect(problem('[1].contains()').message).toBe('contains() takes 1 argument, not 0.');
  });
});

function noteWith(properties: Record<string, string>) {
  return {
    id: 'x',
    name: 'X.md',
    path: 'X.md',
    folder: '',
    ext: 'md',
    size: 0,
    ctime: 0,
    mtime: 0,
    tags: [],
    links: [],
    properties,
  };
}
