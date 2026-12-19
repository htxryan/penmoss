import { describe, expect, it } from 'vitest';
import { evaluate, numberOf, parseFormulas, sortRows, type Table } from '../src/tables';

const table = (
  header: string[],
  rows: string[][],
  formula: string | null = null,
  column = 0,
): Table => ({
  header,
  align: header.map(() => null),
  rows: rows.map((cells, i) => ({ id: `r${i}`, cells })),
  cursor: { row: 0, column },
  formula,
});

const cells = (rows: Table['rows']) => rows.map((row) => row.cells);
const ids = (rows: Table['rows']) => rows.map((row) => row.id);

describe('numberOf', () => {
  it.each([
    ['12', 12],
    ['**12**', 12],
    ['1,200.50', 1200.5],
    ['$3', 3],
    ['-4%', -4],
    ['12 kg', 12],
    ['1e3', 1000],
    ['apples', null],
    ['', null],
    ['12 apples 3', null],
  ])('reads %s as %s', (text, value) => {
    expect(numberOf(text)).toBe(value);
  });
});

describe('sortRows (PEN-364)', () => {
  it('sorts numbers as numbers, keeping empty cells last', () => {
    const t = table(['Qty'], [['10'], [''], ['9'], ['100'], ['2.5']]);
    expect(cells(sortRows(t.rows, 0, false))).toEqual([['2.5'], ['9'], ['10'], ['100'], ['']]);
    expect(cells(sortRows(t.rows, 0, true))).toEqual([['100'], ['10'], ['9'], ['2.5'], ['']]);
  });

  it('sorts words with the numbers in them in order, ignoring case and marks', () => {
    const t = table(['Item'], [['item 10'], ['**Item 2**'], ['apple'], ['Banana']]);
    expect(cells(sortRows(t.rows, 0, false))).toEqual([
      ['apple'],
      ['Banana'],
      ['**Item 2**'],
      ['item 10'],
    ]);
  });

  it('keeps rows that compare the same in their order, and moves whole rows', () => {
    const t = table(
      ['Name', 'Team'],
      [
        ['Ann', 'B'],
        ['Bob', 'A'],
        ['Cy', 'B'],
      ],
    );
    const sorted = sortRows(t.rows, 1, false);
    expect(ids(sorted)).toEqual(['r1', 'r0', 'r2']);
    expect(cells(sorted)[0]).toEqual(['Bob', 'A']);
  });
});

describe('formulas (PEN-364)', () => {
  it('reads the TBLFM line Advanced Tables writes', () => {
    const formulas = parseFormulas('<!-- TBLFM: $3=$1*$2::@>$3=sum(@I..@-1);%.2f -->');
    expect(formulas.map((each) => each.text)).toEqual(['$3=$1*$2', '@>$3=sum(@I..@-1);%.2f']);
    expect(formulas[1]!.places).toBe(2);
  });

  it('fills a column from the others in each body row', () => {
    const t = table(
      ['Qty', 'Price', 'Total'],
      [
        ['2', '1.5', ''],
        ['3', '$4', 'old'],
      ],
      '<!-- TBLFM: $3=$1*$2 -->',
    );
    expect(cells(evaluate(t))).toEqual([
      ['2', '1.5', '3'],
      ['3', '$4', '12'],
    ]);
  });

  it('sums a column into its last row', () => {
    const t = table(
      ['Item', 'Qty'],
      [
        ['Apples', '3'],
        ['Pears', '4'],
        ['Total', ''],
      ],
      '<!-- TBLFM: @>$2=sum(@I..@-1) -->',
    );
    expect(cells(evaluate(t))[2]).toEqual(['Total', '7']);
  });

  it('takes mean, min, max and count, brackets, and a format', () => {
    const t = table(
      ['A', 'B'],
      [
        ['1', ''],
        ['2', ''],
        ['4', ''],
      ],
      '<!-- TBLFM: @2$2=mean(@2$1..@4$1);%.2f::@3$2=max(@2$1..@>$1)-min(@2$1..@>$1)::@4$2=(count(@2$1..@4$1)+1)/2 -->',
    );
    expect(cells(evaluate(t)).map((row) => row[1])).toEqual(['2.33', '3', '2']);
  });

  it('writes results without float noise', () => {
    const t = table(['A', 'B'], [['0.1', '']], '<!-- TBLFM: $2=$1+0.2 -->');
    expect(cells(evaluate(t))).toEqual([['0.1', '0.3']]);
  });

  it.each([
    ['<!-- TBLFM: $2=$1*$9 -->', 'names column 9'],
    ['<!-- TBLFM: $2=foo(@2) -->', 'doesn’t know foo()'],
    ['<!-- TBLFM: $2=$1/0 -->', 'divides by zero'],
    ['<!-- TBLFM: $2 $1 -->', 'has no ='],
    ['<!-- TBLFM: @9$1=1 -->', 'names row 9'],
  ])('says what is wrong with %s, and changes nothing', (formula, words) => {
    const t = table(['A', 'B'], [['1', '2']], formula);
    expect(() => evaluate(t)).toThrow(words);
  });

  it('names which formula failed when there are several', () => {
    const t = table(['A', 'B'], [['1', '2']], '<!-- TBLFM: $2=$1::$2=$7 -->');
    expect(() => evaluate(t)).toThrow('Formula 2 ($2=$7)');
  });

  it('says so when the table has no formulas', () => {
    expect(() => evaluate(table(['A'], [['1']]))).toThrow('no formulas');
  });
});
