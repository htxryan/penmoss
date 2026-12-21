/** restore: taking a note out of Trash. */
import type { Command } from '../command';
import { named } from '../format';
import { resolveNote } from '../refs';

const NOTE_HELP =
  'A note is its id or its exact title, ignoring the case of A–Z only; a note in Trash is named by its id.';

export const restore: Command = {
  name: 'restore',
  onNotebook: 'change',
  summary: 'Take a note out of Trash',
  usage: ['restore <note>'],
  description: [
    'Takes the note out of Trash, back into the folder it was deleted from (the top level if that folder is gone). A note not in Trash stays where it is.',
    NOTE_HELP,
  ],
  flags: [],
  examples: ['penmoss restore 01JABCDEFGHJKMNPQRSTVWXYZ0'],
  async run(context) {
    const [ref] = context.args(['note']);
    const note = await resolveNote(context, ref!);
    // The notebook files it in the same change (restore_note's command): never a note out of
    // Trash and out of every folder.
    const reply = await context.write((notebook) => notebook.restore(note.id));
    context.emit({ id: note.id, restored: reply.restored, folderId: reply.folderId }, () =>
      reply.restored
        ? `Restored ${named(note.title, note.id)} from Trash.`
        : `${named(note.title, note.id)} was not in Trash.`,
    );
  },
};
