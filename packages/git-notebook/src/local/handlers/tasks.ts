/** The local MCP server's task tools (PEN-214): list and toggle checklist items across notes. */
import type { TaskStatusFilter } from '@penmoss/core/tasks';
import { type Handler } from './shared';

export const TASK_HANDLERS: Readonly<Record<string, Handler>> = {
  list_tasks: (notebook, args) => ({
    data: notebook.listTasks({
      ...(args['folderId'] !== undefined ? { folderId: args['folderId'] as string | null } : {}),
      ...(args['status'] !== undefined ? { status: args['status'] as TaskStatusFilter } : {}),
      ...(args['query'] !== undefined ? { query: args['query'] as string } : {}),
      ...(args['limit'] !== undefined ? { limit: args['limit'] as number } : {}),
    }),
  }),
  toggle_task: (notebook, args) => ({
    data: notebook.toggleTask(args['id'] as string, {
      index: args['index'] as number,
      ...(args['checked'] !== undefined ? { checked: args['checked'] as boolean } : {}),
      ...(args['expectedText'] !== undefined
        ? { expectedText: args['expectedText'] as string }
        : {}),
    }),
  }),
};
