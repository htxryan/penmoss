/**
 * Task MCP tool specs (PEN-214): list and toggle checklist items across notes.
 */
import type { TaskStatusFilter } from '@penmoss/core/tasks';
import {
  ID,
  INTO_FOLDER,
  READ,
  WRITE,
  answerData,
  answerList,
  named,
  object,
  pulled,
  withSkipped,
  type Args,
  type ToolSpec,
} from './shared';

export const TASK_TOOLS: readonly ToolSpec[] = [
  {
    name: 'list_tasks',
    title: 'List tasks',
    description:
      'List checklist items (- [ ] / - [x]) and checkbox line symbols (☐ / ☑) across notes. ' +
      'Defaults to open tasks only; pass status "completed" or "all" to see checked items. ' +
      'Each item returns its note id, title, 0-based index (for toggle_task), text and heading.',
    several:
      'List checklist items (- [ ] / - [x]) and checkbox line symbols (☐ / ☑) across every notebook (or one named notebook). ' +
      'Defaults to open tasks only; pass status "completed" or "all" to see checked items. ' +
      'Each item names its notebook, note id, title, 0-based index (for toggle_task), text and heading.',
    inputSchema: object({
      folderId: INTO_FOLDER('whose tasks to list (including subfolders)'),
      status: {
        type: 'string',
        enum: ['open', 'completed', 'all'],
        description: 'open (default), completed, or all.',
      },
      query: {
        type: 'string',
        maxLength: 200,
        description: 'Optional substring filter matched against task text, heading and note title.',
      },
      limit: {
        type: 'integer',
        minimum: 1,
        maximum: 500,
        description: 'Maximum tasks to return (default 200).',
      },
    }),
    write: false,
    annotations: { ...READ, title: 'List tasks' },
    route: { folder: 'folderId' },
    spans: true,
    handler: (notebook, args) => ({
      data: notebook.listTasks({
        ...(args['folderId'] !== undefined ? { folderId: args['folderId'] as string | null } : {}),
        ...(args['status'] !== undefined ? { status: args['status'] as TaskStatusFilter } : {}),
        ...(args['query'] !== undefined ? { query: args['query'] as string } : {}),
        ...(args['limit'] !== undefined ? { limit: args['limit'] as number } : {}),
      }),
    }),
    merge: ({ args, ok, skipped }) => {
      const limit = (args['limit'] as number | undefined) ?? 200;
      const all = ok
        .flatMap((answer) => named(answerList(answer, 'tasks'), answer.notebook.name) as Args[])
        .sort((a, b) => {
          const byTime = Number(b['updatedAt'] ?? 0) - Number(a['updatedAt'] ?? 0);
          if (byTime !== 0) return byTime;
          const noteA = typeof a['noteId'] === 'string' ? a['noteId'] : '';
          const noteB = typeof b['noteId'] === 'string' ? b['noteId'] : '';
          const byNote = noteA.localeCompare(noteB);
          if (byNote !== 0) return byNote;
          return Number(a['index'] ?? 0) - Number(b['index'] ?? 0);
        });
      const total = ok.reduce((sum, answer) => sum + Number(answerData(answer)['total'] ?? 0), 0);
      const tasks = all.slice(0, limit);
      return withSkipped(
        { data: { tasks, total, truncated: total > tasks.length, ...pulled(ok) } },
        skipped,
      );
    },
  },
  {
    name: 'toggle_task',
    title: 'Toggle a task',
    description:
      'Check, uncheck or flip one checklist item or checkbox line symbol in a note in place, without rewriting the rest of the note. ' +
      'Pass index from list_tasks (and optionally expectedText to guard against index shifts).',
    inputSchema: object(
      {
        id: ID,
        index: {
          type: 'integer',
          minimum: 0,
          description: '0-based task index within the note, from list_tasks.',
        },
        checked: {
          type: 'boolean',
          description: 'Set true to complete or false to reopen; omit to flip.',
        },
        expectedText: {
          type: 'string',
          maxLength: 500,
          description: 'Optional task text guard; recovers if another task was inserted above.',
        },
      },
      ['id', 'index'],
    ),
    write: true,
    annotations: { ...WRITE, idempotentHint: true, title: 'Toggle a task' },
    route: { note: true },
    handler: (notebook, args) => ({
      data: notebook.toggleTask(args['id'] as string, {
        index: args['index'] as number,
        ...(args['checked'] !== undefined ? { checked: args['checked'] as boolean } : {}),
        ...(args['expectedText'] !== undefined
          ? { expectedText: args['expectedText'] as string }
          : {}),
      }),
    }),
  },
];
