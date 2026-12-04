import { describe, expect, it } from 'vitest';
import { type Evaluated, parseExpression, evaluate, namesUsed } from '../../../src/bases/expr';
import { context, ev, herbert, problem, run } from './helpers';

describe('names', () => {
  it('a bare name is a note property, as note.name and note["name"] are', () => {
    expect(ev('rating')).toBe(4.5);
    expect(ev('note.rating')).toBe(4.5);
    expect(ev('note["rating"]')).toBe(4.5);
    expect(ev('image-property')).toBe('covers/dune.jpg');
    expect(ev('note["image-property"]')).toBe('covers/dune.jpg');
    expect(ev('note.keys().length')).toBe(11);
  });

  it('a Date property reads as a date, others as written', () => {
    expect(ev('started.isType("date")')).toBe(true);
    expect(ev('note.started.year')).toBe(2026);
  });

  it('this is the note the base is seen from: its fields and its properties', () => {
    expect(ev('this.file.name')).toBe('Frank Herbert.md');
    expect(ev('this.file.folder')).toBe('People');
    expect(ev('this.born')).toBe(1920);
    expect(ev('this.name')).toBe('Frank Herbert.md');
    expect(ev('file.hasLink(this.file)')).toBe(true);
    expect(ev('this', { this: null })).toBeNull();
    expect(ev('this.file.name', { this: null })).toBeNull();
  });
});

describe('formulas', () => {
  const formulas = {
    formatted_price: 'if(price, price.toFixed(2) + " dollars")',
    ppu: '(price / age).toFixed(2)',
    double: 'number(formula.ppu) * 2',
    a: 'formula.b + 1',
    b: 'formula.c + 1',
    c: 'formula.a + 1',
    self: 'formula.self',
    broken: 'price +',
    fails: 'price.nope()',
    uses_value: 'value',
  };
  const file = { ...herbert, properties: { price: 10, age: 4, value: 'mine' } };
  const with_ = { file, formulas };

  it('formula.name gives a formula, which can use others', () => {
    expect(ev('formula.formatted_price', with_)).toBe('10.00 dollars');
    expect(ev('formula.ppu', with_)).toBe('2.50');
    expect(ev('formula["ppu"]', with_)).toBe('2.50');
    expect(ev('formula.double', with_)).toBe(5);
  });

  it('a formula sees the note, not the variables where it is used', () => {
    expect(ev('[1].map(formula.uses_value)', with_)).toEqual(['mine']);
  });

  it('works out each formula once for the row', () => {
    const formulaCache = new Map<string, Evaluated>();
    ev('formula.double', { ...with_, formulaCache });
    expect([...formulaCache.keys()].sort()).toEqual(['double', 'ppu']);
    formulaCache.set('ppu', { ok: true, value: '7' });
    expect(ev('formula.ppu', { ...with_, formulaCache })).toBe('7');
  });

  it('refuses a circle, naming it', () => {
    expect(problem('formula.a', with_)).toEqual({
      message: 'Circular formula: a → b → c → a.',
      at: 'formula.a',
    });
    expect(problem('formula.self', with_).message).toBe('Circular formula: self → self.');
  });

  it('says a missing formula, and a formula’s own problem, at its use', () => {
    expect(problem('1 + formula.nope', with_)).toEqual({
      message: "There's no formula called “nope”.",
      at: 'formula.nope',
    });
    expect(problem('formula.broken', with_).message).toMatch(/^In formula “broken”: /);
    expect(problem('formula.fails', with_)).toMatchObject({
      message: 'In formula “fails”: A number has no function called “nope”.',
      at: 'formula.fails',
    });
    expect(problem('formula', with_).message).toBe('Write formula.name to use a formula.');
  });

  it('lists the properties and formulas an expression reads', () => {
    const parsed = parseExpression(
      'if(price > 2, formula.ppu, note.age + note["x y"]) && file.hasTag("a") && [1].map(value)',
    );
    if (!parsed.ok) throw new Error(parsed.error.message);
    expect(namesUsed(parsed.node)).toEqual({
      properties: ['price', 'age', 'x y'],
      formulas: ['ppu'],
      file: true,
    });
  });
});

describe('errors', () => {
  it('never throw out: every problem comes back with its place', () => {
    for (const text of [
      '1 +',
      'nope()',
      'genres.nope()',
      'formula.x',
      '"a" * 2',
      '-"a"',
      'date("x")',
      '[1](2)',
    ]) {
      const result = run(text);
      expect(result.ok, text).toBe(false);
      if (!result.ok) {
        expect(result.error.start, text).toBeGreaterThanOrEqual(0);
        expect(result.error.end, text).toBeLessThanOrEqual(text.length);
        expect(result.error.end, text).toBeGreaterThan(result.error.start);
      }
    }
  });

  it('evaluate takes a parsed tree', () => {
    const parsed = parseExpression('rating * 2');
    if (!parsed.ok) throw new Error('parse');
    expect(evaluate(parsed.node, context())).toEqual({ ok: true, value: 9 });
  });
});
