import { describe, expect, it } from 'vitest';
import { ev, problem } from './helpers';

describe('empty values', () => {
  it('a missing or empty property is null', () => {
    expect(ev('missing')).toBeNull();
    expect(ev('empty')).toBeNull();
    expect(ev('note.missing')).toBeNull();
  });

  it('every function on null gives null, but isEmpty, isTruthy, isType and toString answer', () => {
    expect(ev('missing.lower()')).toBeNull();
    expect(ev('missing.contains("a")')).toBeNull();
    expect(ev('missing.length')).toBeNull();
    expect(ev('missing[0]')).toBeNull();
    expect(ev('missing.isEmpty()')).toBe(true);
    expect(ev('missing.isTruthy()')).toBe(false);
    expect(ev('missing.isType("null")')).toBe(true);
    expect(ev('missing.toString()')).toBe('');
  });

  it('arithmetic with null is null; text joins it as nothing', () => {
    expect(ev('missing + 1')).toBeNull();
    expect(ev('pages * missing')).toBeNull();
    expect(ev('"Total: " + missing')).toBe('Total: ');
    expect(ev('-missing')).toBeNull();
  });

  it('compares: equal only to null, never ordered', () => {
    expect(ev('missing == null')).toBe(true);
    expect(ev('missing != 0')).toBe(true);
    expect(ev('missing > 0')).toBe(false);
    expect(ev('missing < 0')).toBe(false);
    expect(ev('!missing')).toBe(true);
  });

  it('a summary has no note', () => {
    expect(ev('rating', { file: null })).toBeNull();
    expect(ev('file', { file: null })).toBeNull();
    expect(ev('values.mean()', { file: null, vars: { values: [1, 2, null, 3] } })).toBe(2);
    expect(problem('formula', { file: null }).message).toMatch(/formula\.name/);
  });
});
