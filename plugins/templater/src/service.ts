/**
 * Templater's service (PEN-363): fills its placeholders in a template the app has filled, asking
 * the template's questions first, and names the template a new note in a folder starts from. It
 * reaches nothing else.
 */
import { clockIn } from '@penmoss/core/templates';
import { penmoss, type Asked } from './penmoss';
import { fillTemplater, folderTemplate, questionsIn, type Candidate } from './templater';

penmoss.handle('template:fill', (data) => {
  const asked = data as Asked & {
    readonly markdown: string;
    readonly answers?: Readonly<Record<string, string>>;
  };
  const questions = questionsIn(asked.markdown);
  if (questions.length > 0 && !asked.answers) return { ask: questions };
  return { markdown: fillTemplater(asked.markdown, clockIn(asked.timeZone), asked.answers) };
});

penmoss.handle('template:folder', (data) => {
  const asked = data as Asked & { readonly folder: string; readonly templates: Candidate[] };
  return { template: folderTemplate(asked.folder, asked.templates) };
});
