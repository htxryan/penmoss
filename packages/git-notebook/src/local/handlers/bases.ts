/** The local MCP server's base tools (PEN-272, B13): list, read, query, create and change bases. */
import type { BaseChange } from '@penmoss/model/base-edit';
import { LocalError } from '../notebook';
import { type Handler } from './shared';

/** A query's page when the agent gives no limit. */
const QUERY_PAGE = 100;

export const BASE_HANDLERS: Readonly<Record<string, Handler>> = {
  list_bases: (notebook, args) => ({
    data: {
      bases: notebook.listBases(
        args['folderId'] === undefined ? {} : { folderId: args['folderId'] as string | null },
      ),
    },
  }),
  read_base: (notebook, args) => {
    const id = args['id'] as string;
    const meta = notebook.aboutBase(id);
    const { yaml, definition } = notebook.readBaseFile(id);
    if (args['format'] === 'json') return { data: { ...meta, definition } };
    return { data: { ...meta, yaml }, text: [JSON.stringify(meta), yaml] };
  },
  query_base: (notebook, args) => ({
    data: {
      ...notebook.queryBase({
        id: args['id'] as string,
        ...(args['view'] !== undefined ? { view: args['view'] as string } : {}),
        ...(args['offset'] !== undefined ? { offset: args['offset'] as number } : {}),
        limit: (args['limit'] as number | undefined) ?? QUERY_PAGE,
      }),
    },
  }),
  create_base: (notebook, args) => {
    const id = notebook.createBase({
      folderId: (args['folderId'] as string | null | undefined) ?? null,
      ...(args['title'] !== undefined ? { title: args['title'] as string } : {}),
      ...(args['yaml'] !== undefined ? { yaml: args['yaml'] as string } : {}),
    });
    return { data: notebook.aboutBase(id) };
  },
  update_base: (notebook, args) => {
    const id = args['id'] as string;
    const changes = (args['changes'] as unknown[] | undefined) ?? [];
    if (args['title'] === undefined && args['yaml'] === undefined && changes.length === 0) {
      throw new LocalError(400, 'invalid_request', 'Give title, yaml or changes');
    }
    for (const change of changes) {
      if (
        typeof change !== 'object' ||
        change === null ||
        typeof (change as { op?: unknown }).op !== 'string'
      ) {
        throw new LocalError(400, 'invalid_change', 'Each change is an object with an op');
      }
    }
    notebook.updateBase(id, {
      ...(args['yaml'] !== undefined ? { yaml: args['yaml'] as string } : {}),
      changes: changes as BaseChange[],
      ...(args['title'] !== undefined ? { title: args['title'] as string } : {}),
    });
    return { data: notebook.aboutBase(id) };
  },
};
