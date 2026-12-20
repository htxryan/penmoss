/** daily: opening or creating today’s daily or weekly journal note. */
import { UsageError } from '../args';
import type { Command } from '../command';
import { editJson, editTail } from '../format';
import { noteJson } from './notes-read';
import { sectionErrors } from './notes-write';

export const daily: Command = {
  name: 'daily',
  onNotebook: 'change',
  summary: 'Print today’s daily note, or append to it',
  usage: [
    'daily [--date <YYYY-MM-DD>] [--weekly] [--body]',
    'daily --append (- | <markdown>) [--heading <heading>] [--date <YYYY-MM-DD>] [--weekly]',
  ],
  description: [
    'Gets today’s daily note (“today” in your time zone setting), creating it from your template and filing it under Journal as the apps do if no device has yet, and prints its markdown (--body: without frontmatter).',
    '--append adds markdown at its end, or at the end of the section under --heading; --append - reads it from stdin. --date picks another day; --weekly the weekly note of the week holding it.',
  ],
  flags: [
    {
      name: 'append',
      type: 'string',
      value: 'markdown',
      description: 'Append this markdown; - reads it from stdin',
    },
    {
      name: 'heading',
      type: 'string',
      value: 'heading',
      description: 'With --append: at the end of this section',
    },
    {
      name: 'date',
      type: 'string',
      value: 'YYYY-MM-DD',
      description: 'Another day (default: today)',
    },
    { name: 'weekly', type: 'boolean', description: 'The weekly note instead' },
    { name: 'body', type: 'boolean', description: 'Print only the body, without frontmatter' },
  ],
  examples: [
    'echo "- Shipped the CLI" | penmoss daily --append -',
    'penmoss daily --append "Call the vet" --heading Tasks',
    'penmoss daily --date 2026-10-01 --body',
  ],
  async run(context) {
    context.args([]);
    const date = context.string('date');
    if (date !== undefined && !/^\d{4}-\d{2}-\d{2}$/.test(date))
      throw new UsageError('--date must be YYYY-MM-DD');
    const appendArg = context.string('append');
    const heading = context.string('heading');
    if (appendArg === undefined && heading !== undefined)
      throw new UsageError('--heading goes with --append');
    if (appendArg !== undefined && context.bool('body'))
      throw new UsageError('--body goes without --append');
    const markdown = appendArg === '-' ? await context.io.stdin.read() : appendArg;
    if (markdown !== undefined && !markdown.trim())
      throw new UsageError('nothing to append: the markdown is empty');

    const kind = context.bool('weekly') ? 'weekly' : 'daily';
    const note = await context.write((notebook) =>
      notebook.daily({ period: kind, ...(date !== undefined ? { date } : {}) }),
    );
    const period = 'date' in note ? { date: note.date } : { week: note.week };
    const label = 'date' in note ? `daily note ${note.date}` : `weekly note ${note.week}`;
    if (markdown === undefined) {
      if (note.created && !context.json) context.note(`(Created the ${label} from your template.)`);
      if (note.notice && !context.json) context.note(note.notice);
      context.emit(
        noteJson(note, {
          kind: note.kind,
          ...period,
          timeZone: note.timeZone,
          created: note.created,
          ...(note.restoredFromTrash ? { restoredFromTrash: true } : {}),
        }),
        () => (context.bool('body') ? note.body : note.markdown),
      );
      return;
    }
    const reply = await sectionErrors(
      // No base, as `append` passes none (A170): adding at the end changes nothing already
      // there, and a base would refuse it whenever the section changed since the read above.
      context.write((notebook) =>
        notebook.edit(
          note.id,
          { op: 'append', markdown, ...(heading !== undefined ? { heading } : {}) },
          null,
        ),
      ),
      note.id,
    );
    context.emit(
      { ...editJson(reply), kind: note.kind, ...period, created: note.created },
      () =>
        `Appended to ${label} (${note.id})${editTail(reply)}${note.created ? ' · created from your template' : ''}`,
    );
  },
};

// --- mv ---
