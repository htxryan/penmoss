/**
 * Templater for agents (PEN-363): create_note's `template` and the CLI's `new --template` fill
 * Templater's placeholders as its service does in the apps, with the agent's answers to the
 * template's questions in place of Fill in Template. A question left unanswered is its default
 * (empty when it has none). The cursor means nothing to an agent, so it goes.
 */
import type { TemplateQuestion } from '@penmoss/core/plugin-api';
import type { TemplateClock } from '@penmoss/core/templates';
import { CURSOR_MARK, fillTemplater, questionsIn } from './templater';

/** The template's questions (`{{prompt:Label|default}}`), in order, each label once. */
export const templaterQuestions = (markdown: string): TemplateQuestion[] => questionsIn(markdown);

/** The template with Templater's placeholders filled, `answers` by question name. */
export function fillTemplaterForAgent(
  markdown: string,
  clock: TemplateClock,
  answers: Readonly<Record<string, string>> = {},
): string {
  return fillTemplater(markdown, clock, answers).replaceAll(CURSOR_MARK, '');
}
