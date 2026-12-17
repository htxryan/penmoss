/**
 * The property tools (PEN-377): an agent lists every property with its type and count, renames
 * one in every note and base, and deletes one from every note, as the Properties page does.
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
  return { clone, tool, notebook };
}

const data = (result: ToolResult) => {
  expect(result.isError, result.content[0]?.text).toBeFalsy();
  return result.structuredContent;
};

describe('the property tools (PEN-377)', () => {
  it('list, rename in notes and bases, and delete a property', async () => {
    const { tool, clone, notebook } = await server();
    const make = async (title: string, properties: Record<string, unknown>) =>
      data(await tool('create_note', { title, properties }))['id'] as string;
    const dune = await make('Dune', { status: 'Reading', rating: 5 });
    const piranesi = await make('Piranesi', { status: 'Finished' });
    const both = await make('Both', { status: 'x', stage: 'y' });
    data(await tool('set_property_schema', { name: 'status', type: 'select' }));
    const base = data(
      await tool('create_base', {
        title: 'Books',
        yaml: 'filters: \'status != "Finished"\'\nviews:\n  - type: table\n    name: Table\n    order: [file.name, status]\n',
      }),
    )['id'] as string;
    // A base written in a note (PEN-375) is renamed with the rest.
    const shelf = data(
      await tool('create_note', {
        title: 'Shelf',
        markdown:
          'Mine:\n\n```base\nfilters: \'status == "Finished"\'\nviews:\n  - type: table\n    name: Done\n    order: [file.name, status]\n```\n',
      }),
    )['id'] as string;

    const listed = data(await tool('list_properties', {}))['properties'] as {
      name: string;
      type: string;
      notes: number;
    }[];
    expect(listed.map((row) => [row.name, row.type, row.notes])).toEqual([
      ['rating', 'number', 1],
      ['stage', 'text', 1],
      ['status', 'select', 3],
    ]);
    // The phone's Properties screen lists a property's notes by title.
    expect(notebook.propertyNotes({ name: 'status' }).notes.map((note) => note.title)).toEqual([
      'Both',
      'Dune',
      'Piranesi',
    ]);

    const renamed = data(await tool('rename_property', { from: 'status', to: 'stage' }));
    expect(renamed).toMatchObject({
      notes: [dune, piranesi],
      bases: [base, shelf],
      skipped: [both],
    });
    const markdown = String(data(await tool('read_note', { id: shelf }))['body']);
    expect(markdown).toContain('filters: stage == "Finished"');
    expect(markdown).toContain('- stage');
    expect(markdown).not.toContain('status');
    expect(data(await tool('read_note', { id: dune }))['properties']).toEqual({
      stage: 'Reading',
      rating: 5,
    });
    const definition = readBase(clone.ops.note(base)!);
    expect(definition.filters).toBe('stage != "Finished"');
    expect(definition.views[0]!.order).toEqual(['file.name', 'stage']);
    const schema = data(await tool('get_property_schema', {}))['properties'] as { name: string }[];
    expect(schema.map((entry) => entry.name)).toEqual(['stage']);

    const deleted = data(await tool('delete_property', { name: 'rating' }));
    expect(deleted).toEqual({ name: 'rating', notes: [dune] });
    expect(data(await tool('read_note', { id: dune }))['properties']).toEqual({ stage: 'Reading' });

    const refused = await tool('rename_property', { from: 'stage', to: 'ti/tle' });
    expect(refused.isError).toBe(true);
  });
});
