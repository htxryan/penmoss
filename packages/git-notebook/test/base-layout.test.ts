/**
 * A plugin's layout of a base's view (PEN-376): the phone's base screen asks the engine for the
 * rows its plugin frame draws, with the properties the layout's options name.
 */
import { describe, expect, it } from 'vitest';
import { LocalMcpServer, LocalNotebook } from '../src/local';
import { testNotebook } from './support/notebooks';

describe('baseLayout (PEN-376)', () => {
  it('gives the view’s rows with the properties its options name', async () => {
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
      const result = (JSON.parse(reply!) as { result: { structuredContent: { id: string } } })
        .result;
      return result.structuredContent.id;
    };
    const paris = await tool('create_note', {
      title: 'Paris',
      properties: { coordinates: '48.85, 2.35', kind: 'city' },
    });
    await tool('create_note', { title: 'Plain', properties: { kind: 'city' } });
    const base = await tool('create_base', {
      title: 'Places',
      yaml: 'filters: \'kind == "city"\'\nviews:\n  - type: map\n    name: Map\n    coordinates: note.coordinates\n    order: [file.name]\n',
    });
    const state = notebook.baseLayout({
      id: base,
      options: [{ key: 'coordinates', type: 'property' }],
    });
    expect(state.view).toMatchObject({ name: 'Map', type: 'map' });
    expect(state.base).toEqual({ id: base, title: 'Places' });
    expect(state.embedded).toBe(false);
    expect(state.readOnly).toBe(false);
    expect(state.total).toBe(2);
    const row = state.rows.find((each) => each.id === paris)!;
    expect(row.title).toBe('Paris');
    expect(row.values['note.coordinates']).toBe('48.85, 2.35');
    expect(() => notebook.baseLayout({ id: base, view: 'Nope', options: [] })).toThrow();
  });
});
