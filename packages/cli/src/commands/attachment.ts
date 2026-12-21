/**
 * `penmoss attachment get <note> <path> [--output <file>]` (PEN-405): read an attachment linked
 * from a note, saving it to disk or printing text / metadata.
 */
import { toBase64 } from '@penmoss/core/base64';
import { formatBytes } from '@penmoss/core/words';
import { group, type Command, type Context } from '../command';
import { CliError, EXIT } from '../errors';
import { resolveNote } from '../refs';

const TEXT_ATTACHMENT =
  /\.(?:txt|md|markdown|json|ya?ml|csv|tsv|xml|svg|html?|css|js|ts|py|sh|toml|ini|log)$/i;

async function getAttachment(context: Context): Promise<void> {
  const [noteRef, path] = context.args(['note', 'path']);
  const note = await resolveNote(context, noteRef!);
  const file = await context.read((notebook) => notebook.readAttachment(note.id, path!));
  const outPath = context.string('output');
  const meta = {
    id: note.id,
    path: file.path,
    contentType: file.contentType,
    size: file.bytes.length,
  };
  if (outPath !== undefined) {
    if (!context.io.writeFile) {
      throw new CliError(EXIT.ERROR, 'This CLI cannot write files here.');
    }
    await context.io.writeFile(outPath, file.bytes);
    context.emit(
      { ...meta, output: outPath },
      () => `Saved ${file.path} (${formatBytes(file.bytes.length)}) to ${outPath}.`,
    );
    return;
  }
  const isText = file.contentType.startsWith('text/') || TEXT_ATTACHMENT.test(file.path);
  const text = isText ? new TextDecoder().decode(file.bytes) : undefined;
  context.emit(
    {
      ...meta,
      ...(text !== undefined ? { text } : { base64: toBase64(file.bytes) }),
    },
    () =>
      text !== undefined
        ? text
        : `${file.path}  ${file.contentType}  ${formatBytes(file.bytes.length)}\nPass --output <file> to save the bytes.`,
  );
}

export const attachment: Command = group({
  name: 'attachment',
  onNotebook: true,
  summary: 'Read a picture or file attached to a note',
  usage: ['attachment get <note> <path> [--output <file>]'],
  description: [
    'Reads an attachment that <note> links to (`attachments/<hash>.<ext>`, as `penmoss cat` shows it).',
    'With --output <file>, writes the raw bytes to that file. Without it, text attachments print to stdout; binary files print their type and size (or base64 with --json).',
  ],
  flags: [
    {
      name: 'output',
      short: 'o',
      type: 'string',
      value: 'file',
      description: 'Write the attachment bytes to this file',
    },
  ],
  examples: [
    'penmoss attachment get "Garden plan" attachments/ab12…cd34.png --output plan.png',
    'penmoss attachment get "Notes" attachments/ab12…cd34.csv',
  ],
  subcommands: [{ name: 'get', run: getAttachment }],
});
