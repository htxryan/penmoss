import { describe, expect, it } from 'vitest';
import { asWholeWord, escapeRegExp, mentionPattern, wholeWord } from '../src/whole-word';

describe('whole-word matching and mentionPattern', () => {
  it('treats underscores as word characters across wholeWord, asWholeWord, and mentionPattern', () => {
    const pattern = mentionPattern(['Plan', 'Penmoss Plan'], 'giu')!;
    expect(
      [...'Read Penmoss Plan, then Plan. Not my_Plan, Plan_v2, or planner.'.matchAll(pattern)].map(
        (m) => m[0],
      ),
    ).toEqual(['Penmoss Plan', 'Plan']);

    expect('Read my_Plan today.'.match(wholeWord('Plan'))).toBeNull();
    expect(new RegExp(asWholeWord(escapeRegExp('Plan')), 'giu').test('Plan_v2')).toBe(false);
  });

  it('matches titles that themselves contain underscores only on full word boundaries', () => {
    const pattern = mentionPattern(['my_Plan'], 'iu')!;
    expect(pattern.exec('Use my_Plan here.')?.[0]).toBe('my_Plan');
    expect(pattern.exec('Use other_my_Plan here.')).toBeNull();
    expect(pattern.exec('Use my_Plan_v2 here.')).toBeNull();
  });

  it('ignores blank or punctuation-only names and returns null when none remain', () => {
    expect(mentionPattern(['', '   ', '---', '___'])).toBeNull();
    expect(mentionPattern(['  Plan  ', 'Plan', '---'], 'iu')?.exec('see plan!')?.[0]).toBe('plan');
  });
});
