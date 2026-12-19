/**
 * Templater's service (PEN-363): fills its placeholders in a template the app has filled, asking
 * the template's questions first. It reaches nothing else.
 */
import { clockIn } from '@penmoss/core/templates';
import { penmoss, type Asked } from './penmoss';
import { fillTemplater, questionsIn } from './templater';

penmoss.handle('template:fill', (data) => {
  const asked = data as Asked & {
    readonly markdown: string;
    readonly answers?: Readonly<Record<string, string>>;
  };
  const questions = questionsIn(asked.markdown);
  if (questions.length > 0 && !asked.answers) return { ask: questions };
  return { markdown: fillTemplater(asked.markdown, clockIn(asked.timeZone), asked.answers) };
});
