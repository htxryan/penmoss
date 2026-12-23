import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  DEFAULT_FIND_OPTIONS,
  findCountLabel,
  findInText,
  findPattern,
  MAX_FIND_MATCHES,
  replaceAllInText,
  replacementFor,
  type FindOptions,
} from '../src/find';

const options = (overrides: Partial<FindOptions> = {}): FindOptions => ({
  ...DEFAULT_FIND_OPTIONS,
  ...overrides,
});

function matches(text: string, query: string, overrides: Partial<FindOptions> = {}) {
  const found = findPattern(query, options(overrides));
  if (found.kind !== 'pattern') return found.kind;
  return findInText(text, found.pattern).map((match) => text.slice(match.from, match.to));
}

describe('findPattern', () => {
  it('finds plain text in any case by default, as written (no pattern characters)', () => {
    expect(matches('Tomatoes, tomato. TOMATO', 'tomato')).toEqual(['Tomato', 'tomato', 'TOMATO']);
    expect(matches('a.b axb (c) [d] $1 ^x', '.')).toEqual(['.']);
    expect(matches('(c) [d] $1 ^x \\y', '(c)')).toEqual(['(c)']);
    expect(matches('a+b a\\b', 'a\\b')).toEqual(['a\\b']);
  });

  it('finds straight and curly quotes alike, unless Match Case or a pattern is on', () => {
    const text = 'don’t, don\'t and “so” or "so"';
    expect(matches(text, "don't")).toEqual(['don’t', "don't"]);
    expect(matches(text, 'don’t')).toEqual(['don’t', "don't"]);
    expect(matches(text, '"so"')).toEqual(['“so”', '"so"']);
    expect(matches(text, "don't", { wholeWord: true })).toEqual(['don’t', "don't"]);
    expect(matches(text, "don't", { matchCase: true })).toEqual(["don't"]);
    expect(matches(text, "don't", { regex: true })).toEqual(["don't"]);
  });

  it('Match Case', () => {
    expect(matches('Tomato tomato', 'tomato', { matchCase: true })).toEqual(['tomato']);
  });

  it('Whole Word, in any script', () => {
    expect(matches('bed beds abed bed_x bed.', 'bed', { wholeWord: true })).toEqual(['bed', 'bed']);
    expect(matches('über überall', 'über', { wholeWord: true })).toEqual(['über']);
    expect(matches('日本 日本語', '日本', { wholeWord: true })).toEqual(['日本']);
  });

  it('regular expressions, with flags for lines', () => {
    expect(matches('x1 y22 z333', '\\d{2,}', { regex: true })).toEqual(['22', '333']);
    expect(matches('one\ntwo', '^t\\w+', { regex: true })).toEqual(['two']);
    expect(matches('A-b a-B', 'a-b', { regex: true, matchCase: true })).toEqual([]);
  });

  it('says when there is nothing to find, or the pattern is not valid', () => {
    expect(findPattern('', options()).kind).toBe('empty');
    expect(findPattern('(', options({ regex: true })).kind).toBe('invalid');
    expect(findPattern('(', options()).kind).toBe('pattern');
    expect(findPattern('x'.repeat(5000), options()).kind).toBe('invalid');
  });
});

describe('findInText', () => {
  it('skips empty matches rather than looping on them', () => {
    expect(matches('aaa b', 'a*', { regex: true })).toEqual(['aaa']);
    expect(matches('😀x😀', 'x*', { regex: true })).toEqual(['x']);
    expect(matches('line\nline', '^', { regex: true })).toEqual([]);
  });

  it('stops at its limit', () => {
    const found = findPattern('a', options());
    if (found.kind !== 'pattern') throw new Error('no pattern');
    expect(findInText('a'.repeat(MAX_FIND_MATCHES + 50), found.pattern)).toHaveLength(
      MAX_FIND_MATCHES,
    );
  });

  it('every match is the query, and none overlap (property)', () => {
    fc.assert(
      fc.property(
        fc.string({ maxLength: 60 }),
        fc.string({ minLength: 1, maxLength: 4 }),
        (text, query) => {
          const found = findPattern(query, options({ matchCase: true }));
          if (found.kind !== 'pattern') return;
          const list = findInText(text, found.pattern);
          let end = 0;
          for (const match of list) {
            expect(text.slice(match.from, match.to)).toBe(query);
            expect(match.from).toBeGreaterThanOrEqual(end);
            end = match.to;
          }
        },
      ),
    );
  });
});

describe('replacing', () => {
  it('replaces as typed, even with $ in plain text', () => {
    const found = findPattern('cost', options());
    if (found.kind !== 'pattern') throw new Error('no pattern');
    expect(replaceAllInText('cost and Cost', found.pattern, '$1 price', options())).toEqual({
      text: '$1 price and $1 price',
      count: 2,
    });
  });

  it('fills in groups for a regular expression', () => {
    const regex = options({ regex: true });
    const found = findPattern('(\\w+)@(?<host>\\w+)', regex);
    if (found.kind !== 'pattern') throw new Error('no pattern');
    const text = 'mail ann@home and bob@work';
    expect(replaceAllInText(text, found.pattern, '$2:$1 <$<host>> [$&] $$ $9', regex).text).toBe(
      'mail home:ann <home> [ann@home] $ $9 and work:bob <work> [bob@work] $ $9',
    );
    const [first] = findInText(text, found.pattern);
    expect(replacementFor(text, first!, found.pattern, '$1', regex)).toBe('ann');
  });

  it('keeps Whole Word lookarounds when replacing one match', () => {
    const wordy = options({ regex: true, wholeWord: true });
    const found = findPattern('b(e)d', wordy);
    if (found.kind !== 'pattern') throw new Error('no pattern');
    const text = 'abed bed';
    const list = findInText(text, found.pattern);
    expect(list).toEqual([{ from: 5, to: 8 }]);
    expect(replacementFor(text, list[0]!, found.pattern, '[$1]', wordy)).toBe('[e]');
  });
});

describe('findCountLabel', () => {
  it('reads as the bar shows it', () => {
    expect(findCountLabel({ pattern: 'empty', count: 0, current: -1 })).toBe('');
    expect(findCountLabel({ pattern: 'invalid', count: 0, current: -1 })).toBe(
      'Not a Valid Pattern',
    );
    expect(findCountLabel({ pattern: 'pattern', count: 0, current: -1 })).toBe('No Matches');
    expect(findCountLabel({ pattern: 'pattern', count: 12, current: 2 })).toBe('3 of 12');
    expect(findCountLabel({ pattern: 'pattern', count: 12, current: -1 })).toBe('12 Matches');
    expect(findCountLabel({ pattern: 'pattern', count: MAX_FIND_MATCHES, current: 0 })).toBe(
      '1 of 1,000+',
    );
  });
});
