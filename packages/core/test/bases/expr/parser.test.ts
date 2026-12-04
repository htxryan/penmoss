import { describe, expect, it } from 'vitest';
import { EXPRESSION_MAX, parseExpression } from '../../../src/bases/expr';

const tree = (text: string) => {
  const parsed = parseExpression(text);
  if (!parsed.ok) throw new Error(parsed.error.message);
  return parsed.node;
};

/** A tree written back as fully parenthesised text, to check how it grouped. */
function shape(text: string): string {
  const write = (n: ReturnType<typeof tree>): string => {
    switch (n.type) {
      case 'binary':
        return `(${write(n.left)} ${n.operator} ${write(n.right)})`;
      case 'unary':
        return `${n.operator}${write(n.operand)}`;
      case 'number':
        return String(n.value);
      case 'string':
        return JSON.stringify(n.value);
      case 'name':
        return n.name;
      case 'member':
        return `${write(n.object)}.${n.name}`;
      case 'index':
        return `${write(n.object)}[${write(n.index)}]`;
      case 'call':
        return `${write(n.callee)}(${n.args.map(write).join(', ')})`;
      case 'list':
        return `[${n.items.map(write).join(', ')}]`;
      case 'regexp':
        return `/${n.source}/${n.flags}`;
      default:
        return n.type;
    }
  };
  return write(tree(text));
}

describe('the expression parser', () => {
  it('reads every literal', () => {
    expect(tree('2.5')).toMatchObject({ type: 'number', value: 2.5 });
    expect(tree('"it\\"s"')).toMatchObject({ type: 'string', value: 'it"s' });
    expect(tree("'single'")).toMatchObject({ type: 'string', value: 'single' });
    expect(tree('true')).toMatchObject({ type: 'boolean', value: true });
    expect(tree('null')).toMatchObject({ type: 'null' });
    expect(tree('/a+b/gi')).toMatchObject({ type: 'regexp', source: 'a+b', flags: 'gi' });
    expect(tree('[1, "a"]')).toMatchObject({ type: 'list' });
    expect(tree('{a: 1, "b c": 2}')).toMatchObject({
      type: 'object',
      entries: [{ key: 'a' }, { key: 'b c' }],
    });
  });

  it('groups by JavaScript precedence', () => {
    expect(shape('1 + 2 * 3')).toBe('(1 + (2 * 3))');
    expect(shape('radius * (2 * 3.14)')).toBe('(radius * (2 * 3.14))');
    expect(shape('a || b && c')).toBe('(a || (b && c))');
    expect(shape('a == 1 && b != 2')).toBe('((a == 1) && (b != 2))');
    expect(shape('price > 2.1')).toBe('(price > 2.1)');
    expect(shape('1 - 2 - 3')).toBe('((1 - 2) - 3)');
    expect(shape('!a == b')).toBe('(!a == b)');
    expect(shape('-x % 2')).toBe('(-x % 2)');
  });

  it('reads members, indexes and calls', () => {
    expect(shape('file.hasTag("book")')).toBe('file.hasTag("book")');
    expect(shape('(price / age).toFixed(2)')).toBe('(price / age).toFixed(2)');
    expect(shape('note["price"]')).toBe('note["price"]');
    expect(shape('genres[0].lower()')).toBe('genres[0].lower()');
    expect(shape('[1,2,3].filter(value > 1)')).toBe('[1, 2, 3].filter((value > 1))');
    expect(shape('if(a, "x")')).toBe('if(a, "x")');
  });

  it('joins a hyphen into a name when a letter follows, and subtracts otherwise', () => {
    expect(shape('image-property')).toBe('image-property');
    expect(shape('a - b')).toBe('(a - b)');
    expect(shape('a-1')).toBe('(a - 1)');
  });

  it('tells a regular expression from division by what comes before', () => {
    expect(shape('a / b / c')).toBe('((a / b) / c)');
    expect(shape('"a:b".replace(/:/g, "-")')).toBe('"a:b".replace(/:/g, "-")');
    expect(shape('(4) / 2')).toBe('(4 / 2)');
  });

  it('keeps where every node is', () => {
    const node = tree('a + bc');
    expect(node).toMatchObject({ start: 0, end: 6 });
    if (node.type !== 'binary') throw new Error('binary');
    expect(node.right).toMatchObject({ start: 4, end: 6 });
  });

  it('says what is wrong, and where, without throwing', () => {
    const at = (text: string) => {
      const parsed = parseExpression(text);
      if (parsed.ok) throw new Error(`${text} parsed`);
      return {
        message: parsed.error.message,
        at: text.slice(parsed.error.start, parsed.error.end),
      };
    };
    expect(at('1 +').message).toBeTruthy();
    expect(at('"open').message).toMatch(/quote|string|text/i);
    expect(at('a b').at).toBe('b');
    expect(at('(1').message).toBeTruthy();
    expect(at('5(1)').message).toBeTruthy();
    expect(at('a.').message).toMatch(/name/i);
    expect(parseExpression('').ok).toBe(false);
  });

  it('refuses what is too long or too deep, rather than running out of stack', () => {
    expect(parseExpression('1'.repeat(EXPRESSION_MAX + 1)).ok).toBe(false);
    expect(parseExpression(`${'('.repeat(500)}1${')'.repeat(500)}`).ok).toBe(false);
    expect(parseExpression(`${'('.repeat(50)}1${')'.repeat(50)}`).ok).toBe(true);
  });

  it('answers the same text from its cache', () => {
    expect(parseExpression('a + 1')).toBe(parseExpression('a + 1'));
  });
});
