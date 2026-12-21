import { describe, expect, it } from 'vitest';
import { iconOf, iconParts, iconValue, iconValueProblem } from '../src/ui-data/item-icons';

describe('icons on notes, folders and tags (PEN-371)', () => {
  it('takes a Lucide icon or a character, each with a colour or none', () => {
    for (const value of ['lucide:star', '🌱', 'A', 'lucide:star red', '🌱 #1f7a4d', 'A slate'])
      expect(iconValueProblem(value), value).toBeNull();
    expect(iconValueProblem('lucide:Star')).toBe('not one of Lucide’s icons');
    expect(iconValueProblem('lucide:star crimson')).toBe(
      'its colour is one of the badge presets or #rrggbb',
    );
    expect(iconValueProblem('lucide:star #FFF')).not.toBeNull();
    expect(iconValueProblem(' red')).toBe('an icon is lucide:<name> or a character');
    expect(iconValueProblem(null)).toBeNull();
  });

  it('splits a value into its icon and colour, and puts them back', () => {
    expect(iconParts('lucide:star')).toEqual({ icon: 'lucide:star', colour: null });
    expect(iconParts('lucide:star red')).toEqual({ icon: 'lucide:star', colour: 'red' });
    expect(iconValue('lucide:star', '#1F7A4D')).toBe('lucide:star #1f7a4d');
    expect(iconValue('🌱', null)).toBe('🌱');
    expect(iconOf({ 'icon.note.N1': 'lucide:star red' }, 'note', 'N1')).toBe('lucide:star red');
    expect(iconOf({ 'icon.note.N1': 'lucide:star crimson' }, 'note', 'N1')).toBeNull();
  });
});
