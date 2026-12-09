import { describe, expect, it } from 'vitest';
import { BLOCK_PLACEHOLDER_PATH } from '@penmoss/core/block-picture';
import { LocalMcpServer, LocalNotebook } from '../src/local';
import type { BlockToolSpec } from '../src/local/tools';
import { testNotebook } from './support/notebooks';

// PEN-296 T5: a plug-in block type's tools, made by the host from its manifest. Penmoss knows
// nothing of this block: its name, source, guide and tool come only from the spec.

interface ToolResult {
  isError?: boolean;
  content: { type: string; text: string }[];
  structuredContent: Record<string, unknown>;
}

const stamp = (over: Partial<BlockToolSpec> = {}): BlockToolSpec => ({
  block: 'com.example.stamps/stamp',
  id: 'stamp',
  name: 'Stamp',
  pluginName: 'Stamps',
  source: 'stamp',
  picture: 'svg',
  guide: 'A stamp is JSON: {"word": "…", "colour": "…"}.',
  shipped: false,
  notebooks: null,
  code: [
    {
      name: 'recolour_stamp',
      description: 'Gives a stamp another colour.',
      input: {
        type: 'object',
        properties: { colour: { type: 'string', enum: ['red', 'blue'] } },
        required: ['colour'],
      },
      writes: true,
      run: ({ source, args }) =>
        Promise.resolve({
          text: `Now ${String(args['colour'])}.`,
          change: JSON.stringify({ ...JSON.parse(source), colour: args['colour'] }),
        }),
    },
  ],
  ...over,
});

async function server(spec: BlockToolSpec) {
  const nb = testNotebook();
  const clone = await nb.open('Agent', { create: true, kind: 'agent' });
  const notebook = new LocalNotebook(clone.ops, nb.clock);
  const mcp = new LocalMcpServer({ use: async (_write, run) => run(notebook) }, 'work', undefined, {
    plugins: () => ({ kinds: [], blocks: [spec] }),
  });
  let next = 1;
  const rpc = async (method: string, params?: unknown) =>
    JSON.parse(
      (await mcp.line(
        JSON.stringify({ jsonrpc: '2.0', id: next++, method, ...(params ? { params } : {}) }),
      ))!,
    ) as { result?: unknown };
  const tool = async (name: string, args: Record<string, unknown>) =>
    (await rpc('tools/call', { name, arguments: args })).result as ToolResult;
  const noteId = notebook.create({ title: 'Post', markdown: '# Post\n\nHello.\n\n## Seal\n' }).reply
    .id;
  return { notebook, rpc, tool, noteId };
}

const markdownOf = (notebook: LocalNotebook, id: string) => notebook.content(id).markdown;

describe('a plug-in block type’s tools (PEN-296 T5)', () => {
  it('lists read, create, update and its own tools, with its guide and arguments', async () => {
    const { rpc } = await server(stamp());
    const { tools } = (await rpc('tools/list')).result as {
      tools: {
        name: string;
        description: string;
        inputSchema: { properties: object; required: string[] };
      }[];
    };
    const names = tools.map((each) => each.name);
    expect(names).toEqual(
      expect.arrayContaining([
        'read_stamp',
        'create_stamp',
        'update_stamp',
        'recolour_stamp',
        'list_plugins',
      ]),
    );
    expect(tools.find((each) => each.name === 'create_stamp')!.description).toContain(
      'A stamp is JSON',
    );
    const recolour = tools.find((each) => each.name === 'recolour_stamp')!;
    expect(recolour.inputSchema.properties).toHaveProperty('colour');
    expect(recolour.inputSchema.required).toEqual(['id', 'block', 'colour']);
  });

  it('makes a block with the placeholder, reads it, and changes it, in the note', async () => {
    const { tool, notebook, noteId } = await server(stamp());
    const made = await tool('create_stamp', {
      id: noteId,
      text: '{"word":"Approved","colour":"red"}',
      heading: 'Seal',
    });
    expect(made.isError).toBeFalsy();
    const block = made.structuredContent['block'] as string;
    expect(block).toMatch(/^attachments\/[0-9a-f]{64}\.stamp$/);
    expect(made.structuredContent).toMatchObject({ picture: BLOCK_PLACEHOLDER_PATH, drawn: false });
    expect(markdownOf(notebook, noteId)).toContain(
      `[![Stamp](${BLOCK_PLACEHOLDER_PATH})](${block})`,
    );

    const listed = await tool('read_stamp', { id: noteId });
    expect(listed.structuredContent['blocks']).toEqual([
      { block, picture: BLOCK_PLACEHOLDER_PATH, drawn: false },
    ]);
    expect((await tool('read_stamp', { id: noteId, block })).structuredContent['source']).toBe(
      '{"word":"Approved","colour":"red"}',
    );

    const recoloured = await tool('recolour_stamp', { id: noteId, block, colour: 'blue' });
    expect(recoloured.content[0]!.text).toBe('Now blue.');
    const next = recoloured.structuredContent['block'] as string;
    expect(next).not.toBe(block);
    expect(
      (await tool('read_stamp', { id: noteId, block: next })).structuredContent['source'],
    ).toBe('{"word":"Approved","colour":"blue"}');
    const markdown = markdownOf(notebook, noteId);
    expect(markdown).not.toContain(block);
    expect(markdown).toContain(next);

    const refused = await tool('recolour_stamp', { id: noteId, block: next, colour: 'green' });
    expect(refused.isError).toBe(true);
    expect((await tool('read_stamp', { id: noteId, block })).isError).toBe(true);
  });

  it('links the picture the host draws, and only changes the block it names', async () => {
    const drawn: string[] = [];
    const { tool, notebook, noteId } = await server(
      stamp({
        render: (source) => {
          drawn.push(source);
          return Promise.resolve({
            bytes: new TextEncoder().encode(`<svg>${source.length}</svg>`),
            ext: 'svg',
          });
        },
      }),
    );
    const first = await tool('create_stamp', { id: noteId, text: '{"word":"One"}' });
    const second = await tool('create_stamp', { id: noteId, text: '{"word":"Two"}' });
    expect(first.structuredContent['drawn']).toBe(true);
    expect(first.structuredContent['picture']).not.toBe(BLOCK_PLACEHOLDER_PATH);
    const updated = await tool('update_stamp', {
      id: noteId,
      block: second.structuredContent['block'],
      text: '{"word":"Three"}',
    });
    expect(updated.structuredContent['drawn']).toBe(true);
    const markdown = markdownOf(notebook, noteId);
    expect(markdown).toContain(first.structuredContent['block'] as string);
    expect(markdown).toContain(updated.structuredContent['block'] as string);
    expect(markdown).not.toContain(second.structuredContent['block'] as string);
    expect(drawn).toEqual(['{"word":"One"}', '{"word":"Two"}', '{"word":"Three"}']);
  });

  it('falls back to the placeholder when drawing fails', async () => {
    const { tool, noteId } = await server(
      stamp({ render: () => Promise.reject(new Error('no browser')) }),
    );
    const made = await tool('create_stamp', { id: noteId, text: '{}' });
    expect(made.structuredContent).toMatchObject({ picture: BLOCK_PLACEHOLDER_PATH, drawn: false });
  });

  it('says what it is in list_plugins', async () => {
    const { tool } = await server(stamp());
    const listed = await tool('list_plugins', { name: 'stamp' });
    expect(listed.structuredContent).toMatchObject({
      plugins: [{ what: 'block', id: 'com.example.stamps/stamp', name: 'Stamp', plugin: 'Stamps' }],
    });
  });

  it('gives a client that shows MCP Apps the block’s view, and others none', async () => {
    const html = '<!doctype html><html><body>Stamp</body></html>';
    const viewed = await server(stamp({ view: () => Promise.resolve(html) }));
    const init = (
      await viewed.rpc('initialize', {
        protocolVersion: '2025-06-18',
        capabilities: {
          extensions: {
            'io.modelcontextprotocol/ui': { mimeTypes: ['text/html;profile=mcp-app'] },
          },
        },
      })
    ).result as { capabilities: Record<string, unknown> };
    expect(init.capabilities).toHaveProperty('resources');
    const { tools } = (await viewed.rpc('tools/list')).result as {
      tools: { name: string; _meta?: { ui?: { resourceUri: string } } }[];
    };
    const uri = 'ui://penmoss/blocks/com.example.stamps/stamp';
    for (const name of ['read_stamp', 'create_stamp', 'update_stamp', 'recolour_stamp']) {
      expect(tools.find((each) => each.name === name)!._meta?.ui?.resourceUri).toBe(uri);
    }
    expect(tools.find((each) => each.name === 'list_plugins')!._meta).toBeUndefined();
    const listed = (await viewed.rpc('resources/list')).result as {
      resources: { uri: string; mimeType: string }[];
    };
    expect(listed.resources).toEqual([
      expect.objectContaining({ uri, mimeType: 'text/html;profile=mcp-app' }),
    ]);
    const read = (await viewed.rpc('resources/read', { uri })).result as {
      contents: { uri: string; mimeType: string; text: string }[];
    };
    expect(read.contents[0]).toMatchObject({
      uri,
      mimeType: 'text/html;profile=mcp-app',
      text: html,
    });
    const missing = (await viewed.rpc('resources/read', { uri: 'ui://penmoss/blocks/nope' })) as {
      error?: { code: number };
    };
    expect(missing.error?.code).toBe(-32002);
    // The view gets the block's source; the agent's words leave it out.
    const made = await viewed.tool('create_stamp', { id: viewed.noteId, text: '{"word":"Hi"}' });
    expect(made.structuredContent['source']).toBe('{"word":"Hi"}');
    expect(made.content[0]!.text).not.toContain('Hi');

    const plain = await server(stamp({ view: () => Promise.resolve(html) }));
    await plain.rpc('initialize', { protocolVersion: '2025-06-18', capabilities: {} });
    const plainTools = (await plain.rpc('tools/list')).result as { tools: { _meta?: unknown }[] };
    expect(plainTools.tools.every((each) => each._meta === undefined)).toBe(true);
    expect(
      ((await plain.rpc('resources/list')).result as { resources: unknown[] }).resources,
    ).toEqual([]);
  });
});
