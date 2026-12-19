/**
 * `penmoss tasks` (PEN-214): list open or completed checklist items and checkbox line symbols
 * across a notebook, and toggle them in place.
 */
import type { TaskStatusFilter } from '@penmoss/core/tasks';
import { UsageError } from '../args';
import type { Command, Context } from '../command';
import { resolveFolder, resolveNote } from '../refs';

async function listTasks(context: Context): Promise<void> {
  const all = context.bool('all');
  const completed = context.bool('completed');
  if (all && completed) throw new UsageError('use either --all or --completed, not both');
  const status: TaskStatusFilter = all ? 'all' : completed ? 'completed' : 'open';
  const folder = context.string('folder');
  const folderId = folder === undefined ? undefined : await resolveFolder(context, folder);
  const query = context.string('query');
  const limit = context.number('limit');
  const result = await context.read((notebook) =>
    notebook.listTasks({
      status,
      ...(folderId !== undefined ? { folderId } : {}),
      ...(query !== undefined ? { query } : {}),
      ...(limit !== undefined ? { limit } : {}),
    }),
  );
  context.emit(result, () =>
    result.tasks.length === 0
      ? status === 'open'
        ? 'No open tasks.'
        : 'No tasks.'
      : result.tasks.map((task) => {
          const box = task.checked ? '[x]' : '[ ]';
          const ref = task.noteKey ?? task.shortId;
          const note = task.noteTitle || 'Untitled';
          const heading = task.heading ? ` › ${task.heading}` : '';
          return `${box} ${task.text}  (${ref}#${task.index} · ${note}${heading})`;
        }),
  );
}

async function toggleTask(context: Context, noteRef: string, rawIndex: string): Promise<void> {
  const index = Number(rawIndex);
  if (!Number.isInteger(index) || index < 0) {
    throw new UsageError(`task index must be a non-negative integer (got “${rawIndex}”)`);
  }
  const checked = context.bool('checked');
  const unchecked = context.bool('unchecked');
  if (checked && unchecked) throw new UsageError('use either --checked or --unchecked, not both');
  const targetChecked = checked ? true : unchecked ? false : undefined;
  const note = await resolveNote(context, noteRef);
  const result = await context.write((notebook) =>
    notebook.toggleTask(note.id, {
      index,
      ...(targetChecked !== undefined ? { checked: targetChecked } : {}),
    }),
  );
  context.emit(result, () => `${result.checked ? '[x]' : '[ ]'} ${result.text}`);
}

export const tasks: Command = {
  name: 'tasks',
  onNotebook: 'change',
  summary: 'List and toggle tasks across notes',
  usage: [
    'tasks [ls] [--all | --completed] [--folder <folder>] [--query <text>] [--limit <n>]',
    'tasks toggle <note> <index> [--checked | --unchecked]',
  ],
  description: [
    'Lists every checklist item (- [ ] / - [x]) and checkbox line symbol (☐ / ☑) across the notebook.',
    'Defaults to open tasks only; pass --completed for checked items or --all for both.',
    'toggle flips one task in place by its note (id, short id, key or title) and 0-based index, without rewriting the rest of the note.',
  ],
  flags: [
    { name: 'all', type: 'boolean', description: 'Show both open and completed tasks' },
    { name: 'completed', type: 'boolean', description: 'Show completed tasks only' },
    {
      name: 'folder',
      type: 'string',
      value: 'folder',
      description: 'Limit to one folder and its subfolders',
    },
    {
      name: 'query',
      type: 'string',
      value: 'text',
      description: 'Filter by task text, heading or note title',
    },
    {
      name: 'limit',
      type: 'integer',
      value: 'n',
      description: 'Maximum tasks to return (default 200)',
    },
    { name: 'checked', type: 'boolean', description: 'Mark the task complete (for toggle)' },
    { name: 'unchecked', type: 'boolean', description: 'Mark the task open (for toggle)' },
  ],
  examples: [
    'penmoss tasks',
    'penmoss tasks --folder Work --query "relay"',
    'penmoss tasks --all --json',
    'penmoss tasks toggle "Sprint Plan" 0 --checked',
  ],
  async run(context) {
    const [action, noteRef, indexRef, extra] = context.positionals;
    if (action === undefined || action === 'ls') {
      if (noteRef !== undefined) throw new UsageError(`unexpected argument “${noteRef}”`);
      return listTasks(context);
    }
    if (action === 'toggle') {
      if (noteRef === undefined) throw new UsageError('missing note for toggle');
      if (indexRef === undefined) throw new UsageError('missing task index for toggle');
      if (extra !== undefined) throw new UsageError(`unexpected argument “${extra}”`);
      return toggleTask(context, noteRef, indexRef);
    }
    throw new UsageError(`unknown tasks command “${action}” (ls, toggle)`);
  },
};
