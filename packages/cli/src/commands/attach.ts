/** attach: attaching files and pictures to a note. */
import { MAX_ATTACHMENT_BYTES } from '@penmoss/core/attachments';
import { formatBytes } from '@penmoss/core/words';
import { toBase64 } from '@penmoss/core/base64';
import { UsageError } from '../args';
import type { Command } from '../command';
import { CliError, EXIT } from '../errors';
import { named } from '../format';
import { resolveNote } from '../refs';
import { bestEffort } from '@penmoss/core/best-effort';

const NOTE_HELP =
  'A note is its id or its exact title, ignoring the case of A–Z only; a note in Trash is named by its id.';

export const attach: Command = {
  name: 'attach',
  onNotebook: 'change',
  summary: 'Attach a file or picture to a note',
  usage: ['attach <note> <file> [--alt <text>] [--heading <heading>]'],
  description: [
    `Stores the file and adds it at the end of the note, or of the section under --heading: a picture (PNG, JPEG, GIF, WebP, AVIF) shows in the note, any other file is a link. At most ${formatBytes(MAX_ATTACHMENT_BYTES)}. A file the note already has is not added twice.`,
    NOTE_HELP,
  ],
  flags: [
    {
      name: 'alt',
      type: 'string',
      value: 'text',
      description: 'Words for a picture (its alt text)',
    },
    { name: 'heading', type: 'string', value: 'heading', description: 'Add it under this heading' },
  ],
  examples: ['penmoss attach "Garden plan" bed-layout.png --alt "Bed layout"'],
  async run(context) {
    const [ref, file] = context.args(['note', 'file']);
    if (!context.io.readFile) throw new CliError(EXIT.ERROR, 'This CLI cannot read files here.');
    const tooLarge = (size: number) =>
      new CliError(
        EXIT.REFUSED,
        `${file} is ${formatBytes(size)}; Penmoss keeps files of at most ${formatBytes(MAX_ATTACHMENT_BYTES)}.`,
        'file_too_large',
      );
    // Its size first, so a large file is refused without reading it (T42 review N9).
    const size = await bestEffort(context.io.fileSize?.(file!));
    if (size !== undefined && size > MAX_ATTACHMENT_BYTES) throw tooLarge(size);
    let bytes: Uint8Array;
    try {
      bytes = await context.io.readFile(file!);
    } catch {
      throw new UsageError(`cannot read the file “${file}”`);
    }
    if (bytes.length > MAX_ATTACHMENT_BYTES) throw tooLarge(bytes.length);
    const note = await resolveNote(context, ref!);
    const name = file!.split(/[\\/]/).pop() ?? file!;
    const alt = context.string('alt');
    const heading = context.string('heading');
    const reply = await context.write((notebook) =>
      notebook.attach({
        id: note.id,
        name,
        data: toBase64(bytes),
        ...(alt === undefined ? {} : { alt }),
        ...(heading === undefined ? {} : { heading }),
      }),
    );
    context.emit(reply, () =>
      reply.added
        ? `Attached ${name} to ${named(note.title, note.id)}: ${reply.markdown}`
        : `${named(note.title, note.id)} already has ${name}.`,
    );
  },
};
