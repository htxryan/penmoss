/**
 * How agents fill Penmoss's own plugins' template placeholders (PEN-363): Templater's, as its
 * service does in the apps, with the agent's answers to its questions (`create_note`'s `answers`).
 * Apart from `./agent`, so a host that only fills templates (the phone's engine page) bundles no
 * code-tool engine.
 */
import type { TemplateQuestion } from '@penmoss/core/plugin-api';
import type { TemplateClock } from '@penmoss/core/templates';
import { fillTemplaterForAgent, templaterQuestions } from '@penmoss/plugin-templater/agent';

/** One shipped plugin's template fill, for agents. */
interface AgentTemplateFill {
  readonly id: string;
  readonly name: string;
  questions(markdown: string): TemplateQuestion[];
  fill(markdown: string, clock: TemplateClock, answers: Readonly<Record<string, string>>): string;
}

const SHIPPED_TEMPLATE_FILLS: readonly AgentTemplateFill[] = [
  {
    id: 'app.penmoss.templater',
    name: 'Templater',
    questions: templaterQuestions,
    fill: fillTemplaterForAgent,
  },
];

/** Every question the template asks, each name once, in order. */
export function agentTemplateQuestions(markdown: string): TemplateQuestion[] {
  const out = new Map<string, TemplateQuestion>();
  for (const each of SHIPPED_TEMPLATE_FILLS) {
    for (const question of each.questions(markdown)) {
      if (!out.has(question.name)) out.set(question.name, question);
    }
  }
  return [...out.values()];
}

/** The template with every shipped plugin's placeholders filled, in turn. */
export function fillForAgent(
  markdown: string,
  clock: TemplateClock,
  answers: Readonly<Record<string, string>> = {},
): string {
  return SHIPPED_TEMPLATE_FILLS.reduce((text, each) => each.fill(text, clock, answers), markdown);
}
