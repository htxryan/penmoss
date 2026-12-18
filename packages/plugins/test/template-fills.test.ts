import { describe, expect, it } from 'vitest';
import { plainDate } from '@penmoss/core/periodic';
import { agentTemplateQuestions, fillForAgent } from '../src/template-fills';

const clock = { date: plainDate(2026, 12, 17), hour: 9, minute: 0, second: 0 };

describe('templates filled for agents (PEN-363)', () => {
  it('lists Templater’s questions with their defaults, each once', () => {
    expect(
      agentTemplateQuestions('{{prompt:Who|Sam}} met {{prompt:Where}} and {{prompt:Who}}'),
    ).toEqual([
      { name: 'Who', label: 'Who', value: 'Sam' },
      { name: 'Where', label: 'Where', value: '' },
    ]);
  });

  it('fills Templater’s placeholders with the answers, defaults for the rest, and drops the cursor', () => {
    expect(
      fillForAgent('{{prompt:Who|Sam}} at {{prompt:Where}}, due {{date+1w}}{{cursor}}', clock, {
        Where: 'the office',
      }),
    ).toBe('Sam at the office, due 2026-12-24');
  });
});
