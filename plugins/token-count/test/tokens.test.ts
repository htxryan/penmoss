import { describe, expect, it } from 'vitest';
import { tokensIn, tokensLabel } from '../src/tokens';

describe('a note’s Token Count', () => {
  it('counts with o200k_base, special tokens as text', async () => {
    expect(await tokensIn('')).toBe(0);
    expect(await tokensIn('Hello world')).toBe(2);
    expect(await tokensIn('<|endoftext|>')).toBeGreaterThan(1);
  });

  it('says it as the note’s facts do', () => {
    expect(tokensLabel(1)).toBe('1 token');
    expect(tokensLabel(1204)).toBe('1,204 tokens');
  });
});
