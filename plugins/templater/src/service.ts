/**
 * Templater's service (PEN-363): fills its placeholders in a template the app has filled, asking
 * the template's questions first. It reaches nothing else.
 */
import {
  TEMPLATE_FILL,
  penmossService,
  type PenmossService,
  type PluginAsked,
} from '@penmoss/core/plugin-api';
import { clockIn } from '@penmoss/core/templates';
import { fillTemplater, questionsIn } from './templater';

export function registerService(penmoss: PenmossService): void {
  penmoss.handle(TEMPLATE_FILL, (data) => {
    const asked = data as PluginAsked & {
      readonly markdown: string;
      readonly answers?: Readonly<Record<string, string>>;
    };
    const questions = questionsIn(asked.markdown);
    if (questions.length > 0 && !asked.answers) return { ask: questions };
    return { markdown: fillTemplater(asked.markdown, clockIn(asked.timeZone), asked.answers) };
  });
}

if (typeof globalThis !== 'undefined' && 'penmoss' in globalThis) {
  registerService(penmossService());
}
