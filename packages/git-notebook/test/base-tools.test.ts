/**
 * The base tools (PEN-272, B13): agents list, read, query, create and change bases, over a
 * notebook in memory, through the local MCP server as `penmoss mcp` and the relay serve it.
 */
import { readBase } from '@penmoss/model/base';
import { describe, expect, it } from 'vitest';
import { LocalMcpServer, LocalNotebook } from '../src/local';
import { testNotebook } from './support/notebooks';

interface ToolResult {
  isError?: boolean;
  content: { type: string; text: string }[];
  structuredContent: Record<string, unknown>;
}

async function server() {
  const nb = testNotebook();
  const clone = await nb.open('Agent', { create: true, kind: 'agent' });
  const notebook = new LocalNotebook(clone.ops, nb.clock);
  const mcp = new LocalMcpServer({ use: async (_write, run) => run(notebook) }, 'work');
  let next = 1;
  const tool = async (name: string, args: Record<string, unknown>) => {
    const reply = await mcp.line(
      JSON.stringify({
        jsonrpc: '2.0',
        id: next++,
        method: 'tools/call',
        params: { name, arguments: args },
      }),
    );
    return (JSON.parse(reply!) as { result: ToolResult }).result;
  };
  const reading = clone.ops.createFolder({ name: 'Reading', parentId: null });
  for (const [title, status, rating] of [
    ['Dune', 'Reading', 5],
    ['Piranesi', 'Finished', 4],
    ['Overstory', 'To Read', 3],
  ] as const) {
    await tool('create_note', { title, folderId: reading, properties: { status, rating } });
  }
  return { nb, clone, notebook, tool, reading };
}

const data = (result: ToolResult) => {
  expect(result.isError, result.content[0]?.text).toBeFalsy();
  return result.structuredContent;
};

describe('the base tools (PEN-272)', () => {
  it('make a base, change it by name, read it as YAML or JSON and query its views', async () => {
    const { tool, reading, clone, nb } = await server();
    const made = data(await tool('create_base', { folderId: reading, title: 'Books' }));
    expect(made).toMatchObject({
      title: 'Books',
      folderId: reading,
      folder: 'Reading',
      views: [{ name: 'Table', type: 'table' }],
    });
    const id = made['id'] as string;

    const changed = data(
      await tool('update_base', {
        id,
        title: 'Reading List',
        changes: [
          { op: 'setView', view: 'Table', key: 'order', value: ['file.name', 'status', 'rating'] },
          {
            op: 'setView',
            view: 'table',
            key: 'sort',
            value: [{ property: 'rating', direction: 'DESC' }],
          },
          { op: 'addView', name: 'By Status', layout: 'kanban' },
          {
            op: 'setView',
            view: 'By Status',
            key: 'groupBy',
            value: { property: 'status', direction: 'ASC' },
          },
          { op: 'setFilter', scope: 'view', view: 'Table', expression: 'rating >= 4' },
          { op: 'setFormula', name: 'double', expression: 'rating * 2' },
        ],
      }),
    );
    expect(changed).toMatchObject({
      title: 'Reading List',
      views: [
        { name: 'Table', type: 'table' },
        { name: 'By Status', type: 'kanban' },
      ],
    });

    const listed = data(await tool('list_bases', {}));
    expect(listed['bases']).toEqual([expect.objectContaining({ id, title: 'Reading List' })]);
    expect(data(await tool('list_bases', { folderId: null }))['bases']).toEqual([]);

    const yaml = await tool('read_base', { id });
    expect(yaml.content[1]?.text).toContain('formulas:\n  double: rating * 2');
    expect(yaml.content[1]?.text).toContain('name: By Status');
    const json = data(await tool('read_base', { id, format: 'json' }));
    expect(json['definition']).toMatchObject({
      formulas: { double: 'rating * 2' },
      views: [
        { name: 'Table', type: 'table', filters: { and: ['rating >= 4'] } },
        { name: 'By Status', type: 'kanban', groupBy: { property: 'status' } },
      ],
    });

    const table = data(await tool('query_base', { id, view: 'Table' }));
    expect((table['rows'] as { id: string; title: string }[]).map((row) => row.title)).toEqual([
      'Dune',
      'Piranesi',
    ]);
    expect((table['rows'] as { values: Record<string, unknown> }[])[0]!.values).toMatchObject({
      status: 'Reading',
      rating: 5,
    });
    const board = data(await tool('query_base', { id, view: 'by status', limit: 1 }));
    expect(board).toMatchObject({ total: 3, shown: 3, next: 1 });

    // The .base file, in Obsidian's YAML, in the folder it was made in.
    await clone.engine.sync();
    const file = new TextDecoder().decode(nb.remote.read(nb.head()!, 'Reading/Reading List.base')!);
    expect(file).toContain('views:\n  - type: table\n    name: Table');
  });

  it('applies changes all or none, and says how to fix a refused one', async () => {
    const { tool, reading, clone } = await server();
    const id = data(await tool('create_base', { folderId: reading, title: 'Books' }))[
      'id'
    ] as string;
    const before = readBase(clone.engine.replica.note(id)!);
    const refused = await tool('update_base', {
      id,
      changes: [
        { op: 'addView', name: 'Shelf', layout: 'cards' },
        { op: 'renameView', view: 'Nope', name: 'X' },
      ],
    });
    expect(refused.isError).toBe(true);
    expect(refused.content[0]?.text).toContain('read_base');
    expect(readBase(clone.engine.replica.note(id)!)).toEqual(before);
    const clash = await tool('update_base', {
      id,
      changes: [{ op: 'addView', name: 'table', layout: 'table' }],
    });
    expect(clash.isError).toBe(true);
    const last = await tool('update_base', { id, changes: [{ op: 'deleteView', view: 'Table' }] });
    expect(last.isError).toBe(true);
    expect((await tool('update_base', { id })).isError).toBe(true);
  });

  it('writes a whole base from YAML, keeping a view while its name is kept', async () => {
    const { tool, reading, clone, notebook } = await server();
    const bad = await tool('create_base', { folderId: reading, yaml: 'views: [' });
    expect(bad.isError).toBe(true);
    const twice = await tool('create_base', {
      yaml: 'views:\n  - type: table\n    name: A\n  - type: cards\n    name: a\n',
    });
    expect(twice.isError).toBe(true);
    expect(notebook.listBases()).toEqual([]);

    const id = data(
      await tool('create_base', {
        folderId: reading,
        title: 'Shelf',
        yaml: 'filters:\n  and:\n    - file.inFolder("Reading")\nviews:\n  - type: cards\n    name: Covers\n    image: note.cover\n',
      }),
    )['id'] as string;
    const covers = readBase(clone.engine.replica.note(id)!).views[0]!;
    expect(covers).toMatchObject({
      type: 'cards',
      name: 'Covers',
      settings: { image: 'note.cover' },
    });
    data(
      await tool('update_base', {
        id,
        yaml: 'views:\n  - type: table\n    name: All\n  - type: cards\n    name: Covers\n',
      }),
    );
    const after = readBase(clone.engine.replica.note(id)!);
    expect(after.filters).toBeUndefined();
    expect(after.views.map((view) => view.name)).toEqual(['All', 'Covers']);
    expect(after.views[1]!.id).toBe(covers.id);
  });

  it('keeps the note tools off a base, pointing at the base tools', async () => {
    const { tool, reading } = await server();
    const id = data(await tool('create_base', { folderId: reading, title: 'Books' }))[
      'id'
    ] as string;
    const read = await tool('read_note', { id });
    expect(read.isError).toBe(true);
    expect(read.content[0]?.text).toContain('read_base');
    const view = await tool('query_base', { id, view: 'Nope' });
    expect(view.isError).toBe(true);
    expect(view.content[0]?.text).toContain('read_base');
  });
});
