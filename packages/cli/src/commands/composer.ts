/** template ls, merge and random: templates and Note Composer from the command line (PEN-363, PEN-373). */
import { UsageError } from '../args';
import { type Command, type Context, group } from '../command';
import { dim, named } from '../format';
import { resolveFolder, resolveNote } from '../refs';

const NOTE_HELP =
  'A note is its id or its exact title, ignoring the case of A–Z only; a title several notes share is an error listing their ids.';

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

export const merge: Command = {
  name: 'merge',
  onNotebook: 'change',
  summary: 'Merge a note into another',
  usage: ['merge <note> <into> [--start]'],
  description: [
    'Merges the note into another, as Merge into Note does in the app: its text goes at the end of <into> (or the start, with --start), its tags and properties join (<into>’s own win), every link to it points at <into>, and it goes to Trash.',
    NOTE_HELP,
  ],
  flags: [{ name: 'start', type: 'boolean', description: 'Put its text at the start of <into>' }],
  examples: ['penmoss merge "Kitchen ideas" "Kitchen"', 'penmoss merge "Old plan" Plan --start'],
  async run(context) {
    const [ref, intoRef] = context.args(['note', 'into']);
    const from = await resolveNote(context, ref!);
    const into = await resolveNote(context, intoRef!);
    const merged = await context.write((notebook) =>
      notebook.mergeNotes(from.id, into.id, context.bool('start') ? 'start' : 'end'),
    );
    context.emit(
      merged,
      () =>
        `Merged ${named(from.title ?? ref, from.id)} into ${named(into.title ?? intoRef, into.id)}${
          merged.relinked > 0
            ? ` · ${merged.relinked} ${merged.relinked === 1 ? 'note' : 'notes'} relinked`
            : ''
        }.`,
    );
  },
};

export const random: Command = {
  name: 'random',
  onNotebook: 'read',
  summary: 'Pick a random note',
  usage: ['random [--folder <folder>] [--tag <tag>]'],
  description: [
    'Prints a note picked at random, as Open Random Note does in the app: from the whole notebook, a folder and its subfolders (--folder, its path or id), or the notes with a tag or one nested under it (--tag).',
  ],
  flags: [
    { name: 'folder', type: 'string', value: 'folder', description: 'Only this folder and below' },
    { name: 'tag', type: 'string', value: 'tag', description: 'Only notes with this tag' },
  ],
  examples: [
    'penmoss random',
    'penmoss random --tag ideas',
    'penmoss cat "$(penmoss random --json | jq -r .id)"',
  ],
  async run(context) {
    context.args([]);
    const folderRef = context.string('folder');
    const folderId = folderRef === undefined ? null : await resolveFolder(context, folderRef);
    const tag = context.string('tag')?.trim().replace(/^#/, '');
    if (tag === '') throw new UsageError('--tag needs a tag');
    const picked = await context.read((notebook) => {
      const id = notebook.randomNote({ folderId, tag: tag ?? null });
      return id ? notebook.noteSummary(id) : null;
    });
    if (!picked) {
      context.emit({ id: null }, () => 'No note matches.');
      return;
    }
    context.emit({ id: picked.id, title: picked.title }, () => named(picked.title, picked.id));
  },
};
