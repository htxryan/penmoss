/** The local MCP server's tool handlers, by area (T19 of PEN-219). */
import { COMMENT_HANDLERS } from '../comment-tools';
import { BASE_HANDLERS } from './bases';
import { FOLDERS_HANDLERS } from './folders';
import { HISTORY_HANDLERS } from './history';
import { READING_HANDLERS } from './reading';
import { SETTINGS_HANDLERS } from './settings';
import type { Handler } from './shared';
import { TASK_HANDLERS } from './tasks';
import { WRITING_HANDLERS } from './writing';

export type { Handler } from './shared';

export const HANDLERS: Readonly<Record<string, Handler>> = {
  ...HISTORY_HANDLERS,
  ...READING_HANDLERS,
  ...WRITING_HANDLERS,
  ...FOLDERS_HANDLERS,
  ...SETTINGS_HANDLERS,
  ...BASE_HANDLERS,
  ...TASK_HANDLERS,
  ...COMMENT_HANDLERS,
};
