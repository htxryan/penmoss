import { describe, expect, it } from 'vitest';
import { ev, problem } from './helpers';

describe('regular expressions', () => {
  it('matches', () => {
    expect(ev('/abc/.matches("abcde")')).toBe(true);
    expect(ev('/^abc$/.matches("abcde")')).toBe(false);
    expect(ev('/ABC/i.matches("abc")')).toBe(true);
    expect(ev('/a/g.matches("a") && /a/g.matches("a")')).toBe(true);
  });

  it('work in replace and split', () => {
    expect(ev('"a1b22c".split(/\\d+/)')).toEqual(['a', 'b', 'c']);
    expect(ev('"a1b22c".replace(/\\d/g, "")')).toBe('abc');
  });

  it('says one that cannot be read', () => {
    expect(problem('/(/.matches("a")').message).toMatch(/regular expression|unterminated|group/i);
    expect(problem('/a/.matches(1)').at).toBe('1');
  });
});
