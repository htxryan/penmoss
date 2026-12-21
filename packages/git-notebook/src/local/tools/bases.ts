/**
 * Base MCP tool specs (PEN-272, B13): list, read, query, create and change bases.
 */
import type { BaseChange } from '@penmoss/model/base-edit';
import { LocalError } from '../catalog';
import { ID, INTO_FOLDER, READ, WRITE, object, type ToolSpec } from './shared';

/** A query's page when the agent gives no limit. */
const QUERY_PAGE = 100;

export const BASE_TOOLS: readonly ToolSpec[] = [
  {
    name: 'list_bases',
    title: 'List the bases',
    description:
      'The bases in this notebook: each one’s id, title, folder and views (name and layout). ' +
      'A base is a saved view over notes and their properties, kept as an Obsidian .base file: read_base gives its definition, query_base its rows. Give folderId for one folder’s (null: the top level).',
    several:
      'The bases in every notebook (pass notebook for one): each one’s id, title, folder and views (name and layout). ' +
      'A base is a saved view over notes and their properties, kept as an Obsidian .base file: read_base gives its definition, query_base its rows. Give folderId for one folder’s (null: the top level).',
    inputSchema: object({ folderId: INTO_FOLDER('whose bases to list') }),
    write: false,
    annotations: { ...READ, title: 'List the bases' },
    route: { folder: 'folderId' },
    spans: true,
    handler: (notebook, args) => ({
      data: {
        bases: notebook.listBases(
          args['folderId'] === undefined ? {} : { folderId: args['folderId'] as string | null },
        ),
      },
    }),
  },
  {
    name: 'read_base',
    title: 'Read a base',
    description:
      'A base’s whole definition, as its .base file’s YAML (format yaml, the default) or as JSON: its filters (and, or, not of expressions), formulas, property display names, summaries and views. ' +
      'Each view has a name, unique in the base, a type (table, kanban for a Board, cards, list, or a plugin’s layout such as map, drawn while its plugin is on), its own filters, order (the properties shown, e.g. file.name, status, formula.age), sort, groupBy, summaries, limit and settings.',
    inputSchema: object(
      {
        id: { ...ID, description: 'The base’s id or short id, from list_bases.' },
        format: {
          type: 'string',
          enum: ['yaml', 'json'],
          description: 'yaml (default) or json.',
        },
      },
      ['id'],
    ),
    write: false,
    annotations: { ...READ, title: 'Read a base' },
    route: { note: true },
    handler: (notebook, args) => {
      const id = args['id'] as string;
      const meta = notebook.aboutBase(id);
      const { yaml, definition } = notebook.readBaseFile(id);
      if (args['format'] === 'json') return { data: { ...meta, definition } };
      return { data: { ...meta, yaml }, text: [JSON.stringify(meta), yaml] };
    },
  },
  {
    name: 'query_base',
    title: 'Query a base',
    description:
      'Run one view of a base, picked by its name (the first view when left out): the notes it shows, each with its id, title and the value of every column (properties, file facts and evaluated formulas), its groups, its summaries and how many notes match. ' +
      'Rows come in pages: pass offset (from next) for the next one.',
    inputSchema: object(
      {
        id: { ...ID, description: 'The base’s id or short id, from list_bases.' },
        view: {
          type: 'string',
          maxLength: 200,
          description: 'The view’s name, e.g. "By Status".',
        },
        offset: {
          type: 'integer',
          minimum: 0,
          description: 'The first row to give (next from the last page).',
        },
        limit: {
          type: 'integer',
          minimum: 1,
          maximum: 500,
          description: 'How many rows (default 100).',
        },
      },
      ['id'],
    ),
    write: false,
    annotations: { ...READ, title: 'Query a base' },
    route: { note: true },
    handler: (notebook, args) => ({
      data: {
        ...notebook.queryBase({
          id: args['id'] as string,
          ...(args['view'] !== undefined ? { view: args['view'] as string } : {}),
          ...(args['offset'] !== undefined ? { offset: args['offset'] as number } : {}),
          limit: (args['limit'] as number | undefined) ?? QUERY_PAGE,
        }),
      },
    }),
  },
  {
    name: 'create_base',
    title: 'Create a base',
    description:
      'Make a base in a folder (folderId; null or left out: the top level). Without yaml it has one Table of the folder’s notes, as the app’s New Base makes it; with yaml, a .base file’s YAML (as read_base gives it and Obsidian writes it), it is exactly that. ' +
      'Its title names its .base file.',
    several:
      'Make a base in a folder (folderId, which finds its notebook; null or left out: the top level of the notebook you pass). Without yaml it has one Table of the folder’s notes, as the app’s New Base makes it; with yaml, a .base file’s YAML (as read_base gives it and Obsidian writes it), it is exactly that. ' +
      'Its title names its .base file.',
    inputSchema: object({
      folderId: INTO_FOLDER('to make the base in'),
      title: {
        type: 'string',
        maxLength: 200,
        description: 'The base’s title, e.g. Reading List.',
      },
      yaml: {
        type: 'string',
        maxLength: 100_000,
        description: 'The whole base as a .base file’s YAML.',
      },
    }),
    write: true,
    annotations: { ...WRITE, title: 'Create a base' },
    route: { folder: 'folderId' },
    handler: (notebook, args) => {
      const id = notebook.createBase({
        folderId: (args['folderId'] as string | null | undefined) ?? null,
        ...(args['title'] !== undefined ? { title: args['title'] as string } : {}),
        ...(args['yaml'] !== undefined ? { yaml: args['yaml'] as string } : {}),
      });
      return { data: notebook.aboutBase(id) };
    },
  },
  {
    name: 'update_base',
    title: 'Change a base',
    description:
      'Change any part of a base. yaml replaces its whole definition with a .base file’s YAML (read_base first; a view keeps its place in the apps while its name is kept). ' +
      'changes are applied in order, each an object with op: ' +
      'addView {name, layout: table, kanban, cards, list or a plugin’s layout such as map}; renameView {view, name}; duplicateView {view}; deleteView {view}; ' +
      'setView {view, key: order, sort, groupBy, groupOrder, summaries or limit, value (null removes it)}; ' +
      'setSetting {view, key, value} for other view settings (e.g. image, cardSize, rowHeight); ' +
      'setFilter {scope: all (every view) or view, view, expression (e.g. status == "Reading"; empty or true clears it)}; ' +
      'setFormula {name, expression (null removes it)}; setDisplayName {property, name}; setNewNotesIn {folderId, or "/" for the top level, or null}. ' +
      'Views go by name, unique in the base. title renames the base.',
    inputSchema: object(
      {
        id: { ...ID, description: 'The base’s id or short id, from list_bases.' },
        title: { type: 'string', maxLength: 200, description: 'A new title for the base.' },
        yaml: {
          type: 'string',
          maxLength: 100_000,
          description: 'The whole base as a .base file’s YAML.',
        },
        changes: {
          type: 'array',
          maxItems: 100,
          items: { type: 'object', description: 'One change: { op, … } as above.' },
          description: 'Changes applied in order, after yaml when both are given.',
        },
      },
      ['id'],
    ),
    write: true,
    annotations: { ...WRITE, destructiveHint: true, title: 'Change a base' },
    route: { note: true },
    handler: (notebook, args) => {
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
  },
];
