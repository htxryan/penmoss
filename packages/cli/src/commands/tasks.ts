/**
 * `penmoss tasks` (PEN-214, PEN-434): list open or completed checklist items and checkbox line
 * symbols across a notebook, by note or by due date, toggle them and set their due dates in place.
 */
import { parsePlainDate } from '@penmoss/core/periodic';
import type { TaskStatusFilter } from '@penmoss/core/tasks';
import { UsageError } from '../args';
import { group, type Command, type Context } from '../command';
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
  const sort = context.string('sort');
  if (sort !== undefined && sort !== 'recent' && sort !== 'due') {
    throw new UsageError(`--sort must be recent or due (got “${sort}”)`);
  }
  const dueBy = context.string('due-by');
  const result = await context.read((notebook) =>
    notebook.listTasks({
      status,
      ...(folderId !== undefined ? { folderId } : {}),
      ...(query !== undefined ? { query } : {}),
      ...(limit !== undefined ? { limit } : {}),
      ...(sort !== undefined ? { sort } : {}),
      ...(dueBy !== undefined ? { dueBy: day(dueBy, '--due-by') } : {}),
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

function day(value: string, name: string): string {
  if (!parsePlainDate(value)) {
    throw new UsageError(`${name} must be a day as YYYY-MM-DD (got “${value}”)`);
  }
  return value;
}

function taskIndex(rawIndex: string): number {
  const index = Number(rawIndex);
  if (!Number.isInteger(index) || index < 0) {
    throw new UsageError(`task index must be a non-negative integer (got “${rawIndex}”)`);
  }
  return index;
}

/** `tasks due <note> <index> <date|none>`. */
async function setTaskDue(
  context: Context,
  noteRef: string,
  rawIndex: string,
  rawDue: string,
): Promise<void> {
  const index = taskIndex(rawIndex);
  const due = rawDue === 'none' ? null : day(rawDue, 'the due date');
  const note = await resolveNote(context, noteRef);
  const result = await context.write((notebook) => notebook.setTaskDue(note.id, { index, due }));
  context.emit(result, () => `${result.checked ? '[x]' : '[ ]'} ${result.text}`);
}

async function toggleTask(context: Context, noteRef: string, rawIndex: string): Promise<void> {
  const index = taskIndex(rawIndex);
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

export const tasks: Command = group({
  name: 'tasks',
  onNotebook: true,
  default: 'ls',
  summary: 'List tasks across notes, tick them and set their due dates',
  usage: [
    'tasks [ls] [--all | --completed] [--folder <folder>] [--query <text>] [--sort recent|due] [--due-by <date>] [--limit <n>]',
    'tasks toggle <note> <index> [--checked | --unchecked]',
    'tasks due <note> <index> <date | none>',
  ],
  description: [
    'Lists every checklist item (- [ ] / - [x]) and checkbox line symbol (☐ / ☑) across the notebook.',
    'Defaults to open tasks only; pass --completed for checked items or --all for both.',
    'toggle flips one task in place by its note (id, short id, key or title) and 0-based index, without rewriting the rest of the note.',
    'due sets a task’s due date (YYYY-MM-DD), or removes it (none). It is kept in the task’s text as 📅 2026-12-24.',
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
      name: 'sort',
      type: 'string',
      value: 'order',
      description: 'recent (default), or due: the soonest due first',
    },
    {
      name: 'due-by',
      type: 'string',
      value: 'date',
      description: 'Only tasks due on this day or before it (YYYY-MM-DD)',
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
    'penmoss tasks --sort due --due-by 2026-12-31',
    'penmoss tasks toggle "Sprint Plan" 0 --checked',
    'penmoss tasks due "Sprint Plan" 0 2026-12-24',
  ],
  subcommands: [
    {
      name: 'ls',
      async run(context) {
        context.args([]);
        return listTasks(context);
      },
    },
    {
      name: 'toggle',
      changes: true,
      async run(context) {
        const [noteRef, indexRef] = context.args(['note', 'task index']);
        return toggleTask(context, noteRef!, indexRef!);
      },
    },
    {
      name: 'due',
      changes: true,
      async run(context) {
        const [noteRef, indexRef, due] = context.args(['note', 'task index', 'date']);
        return setTaskDue(context, noteRef!, indexRef!, due!);
      },
    },
  ],
});
