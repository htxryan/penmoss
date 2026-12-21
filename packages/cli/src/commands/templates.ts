/** template ls: listing the notebook’s templates and their questions (PEN-363). */
import { type Command, type Context, group } from '../command';
import { dim } from '../format';

/** Templates (B9, A1958): one group, `template ls` the notebook's templates. */
export const template: Command = group({
  name: 'template',
  onNotebook: true,
  summary: 'List the notebook’s templates',
  usage: ['template ls'],
  description: [
    'ls lists the notes in the notebook’s Templates folder (set in Settings → Templates) and the folders below it, with the questions each asks (Templater’s). Make a note from one with penmoss new --template, answering them with --answer.',
  ],
  flags: [],
  examples: ['penmoss template ls', 'penmoss new --template Meeting'],
  subcommands: [{ name: 'ls', run: listTemplates }],
});

async function listTemplates(context: Context): Promise<void> {
  context.args([]);
  const listed = await context.read((notebook) => {
    const read = notebook.templates();
    return {
      ...read,
      templates: read.templates.map((template) => {
        const questions = notebook.templateQuestions(template.id);
        return questions.length > 0
          ? {
              ...template,
              questions: questions.map((question) => ({
                label: question.label,
                ...(question.value ? { default: question.value } : {}),
              })),
            }
          : template;
      }),
    };
  });
  context.emit(listed, () =>
    listed.folderId === null
      ? 'No Templates folder yet: choose one in Settings → Templates.'
      : listed.templates.length === 0
        ? 'No templates yet: add a note to the Templates folder.'
        : listed.templates.flatMap((template) => [
            `${template.title}${template.folder ? `  ${dim(template.folder, context.color)}` : ''}  ${dim(template.id, context.color)}`,
            ...('questions' in template
              ? [`  asks: ${template.questions.map((question) => question.label).join(', ')}`]
              : []),
          ]),
  );
}
