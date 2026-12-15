import { describe, expect, it } from 'vitest';
import { LocalMcpServer, LocalNotebook, type NotebookSet } from '../src/local';
import { kindTools, type KindToolSpec } from '../src/local/tools';
import { testNotebook } from './support/notebooks';

// PEN-296 T5: a plugin kind's tools, made by the host from its manifest.

interface ToolResult {
  isError?: boolean;
  content: { type: string; text: string }[];
  structuredContent: Record<string, unknown>;
}

const PAGE = 'app.penmoss.pages/page';
const NO_INPUT = { type: 'object', properties: {} } as const;

const pages = (over: Partial<KindToolSpec> = {}): KindToolSpec => ({
  kind: PAGE,
  name: 'Page',
  pluginName: 'Pages',
  ext: 'page',
  guide: 'Keep libraries in the page’s own files.',
  shipped: true,
  notebooks: null,
  code: [
    {
      name: 'check_page',
      description: 'Finds what a page names that it doesn’t have.',
      input: NO_INPUT,
      writes: false,
      run: ({ files }) =>
        Promise.resolve(
          files['index.html']?.includes('app.js') && !files['app.js']
            ? { text: 'index.html names app.js, which the page lacks.' }
            : { text: 'Nothing missing.' },
        ),
    },
  ],
  ...over,
});

async function server(
  specs: () => readonly KindToolSpec[] = () => [pages()],
  notify?: (message: object) => void,
) {
  const nb = testNotebook();
  const clone = await nb.open('Agent', { create: true, kind: 'agent' });
  const notebook = new LocalNotebook(clone.ops, nb.clock);
  const mcp = new LocalMcpServer({ use: async (_write, run) => run(notebook) }, 'work', undefined, {
    plugins: () => Promise.resolve({ kinds: specs(), blocks: [] }),
    ...(notify ? { notify } : {}),
  });
  let next = 1;
  const rpc = async (method: string, params?: unknown) => {
    const reply = await mcp.line(
      JSON.stringify({ jsonrpc: '2.0', id: next++, method, ...(params ? { params } : {}) }),
    );
    return JSON.parse(reply!) as { result?: unknown; error?: { code: number; message: string } };
  };
  const tool = async (name: string, args: Record<string, unknown>) =>
    (await rpc('tools/call', { name, arguments: args })).result as ToolResult;
  return { notebook, rpc, tool, mcp };
}

describe('a plugin kind’s tools (PEN-296 T5)', () => {
  it('lists them with the kind’s guide, and says what they are for', async () => {
    const { rpc } = await server();
    const listed = (await rpc('tools/list')).result as {
      tools: { name: string; description: string; annotations: { readOnlyHint: boolean } }[];
    };
    const names = listed.tools.map((each) => each.name);
    for (const name of [
      'create_page',
      'read_page',
      'write_page_file',
      'edit_page_file',
      'delete_page_file',
      'rename_page_file',
      'check_page',
    ]) {
      expect(names).toContain(name);
    }
    const create = listed.tools.find((each) => each.name === 'create_page')!;
    expect(create.description).toContain('Keep libraries in the page’s own files.');
    expect(listed.tools.find((each) => each.name === 'check_page')!.annotations.readOnlyHint).toBe(
      true,
    );
    const init = (await rpc('initialize', { protocolVersion: '2025-06-18' })).result as {
      instructions: string;
    };
    expect(init.instructions).toContain('kind app.penmoss.pages/page');
    expect(init.instructions).toContain('create_page, read_page');
  });

  it('makes a page, reads, writes, edits, renames and deletes its files', async () => {
    const { tool, notebook } = await server();
    const made = await tool('create_page', {
      title: 'Garden Dashboard',
      files: { 'index.html': '<script src="app.js"></script><h1>Beds</h1>' },
    });
    expect(made.isError).toBeFalsy();
    const id = made.structuredContent['id'] as string;
    expect(notebook.readItem(id, PAGE).title).toBe('Garden Dashboard');

    expect((await tool('check_page', { id })).structuredContent['result']).toBe(
      'index.html names app.js, which the page lacks.',
    );
    expect(
      (await tool('write_page_file', { id, path: 'app.js', text: 'let n = 1;' })).structuredContent,
    ).toMatchObject({ created: true });
    expect((await tool('check_page', { id })).structuredContent['result']).toBe('Nothing missing.');
    expect(
      (await tool('edit_page_file', { id, path: 'app.js', find: 'n = 1', replace: 'n = 2' }))
        .structuredContent,
    ).toMatchObject({ replaced: 1 });
    expect(notebook.readItemFile(id, PAGE, 'app.js')).toBe('let n = 2;');

    const ambiguous = await tool('edit_page_file', {
      id,
      path: 'index.html',
      find: '<',
      replace: '[',
    });
    expect(ambiguous.isError).toBe(true);
    expect(ambiguous.content[0]!.text).toContain('text_ambiguous');

    await tool('rename_page_file', { id, from: 'app.js', to: 'js/app.js' });
    const read = await tool('read_page', { id });
    expect(read.structuredContent['files']).toEqual([
      expect.objectContaining({ path: 'index.html', kind: 'text' }),
      { path: 'js/app.js', kind: 'text', chars: 10, text: 'let n = 2;' },
    ]);
    expect((await tool('read_page', { id, path: 'js/app.js' })).structuredContent['text']).toBe(
      'let n = 2;',
    );

    await tool('delete_page_file', { id, path: 'js/app.js' });
    const gone = await tool('read_page', { id, path: 'js/app.js' });
    expect(gone.isError).toBe(true);
    expect(gone.content[0]!.text).toContain('file_not_found');

    const bad = await tool('write_page_file', { id, path: '../escape.js', text: 'x' });
    expect(bad.isError).toBe(true);
    expect(bad.content[0]!.text).toContain('bad_path');
  });

  it('finds pages by their words, lists them with their kind, and the note tools refuse them', async () => {
    const { tool } = await server();
    const id = (
      await tool('create_page', {
        title: 'Garden Dashboard',
        files: { 'index.html': '<h1>Raised beds and tomatoes</h1>' },
      })
    ).structuredContent['id'] as string;
    const found = (await tool('search_notes', { query: 'tomatoes', mode: 'full-text' }))
      .structuredContent['results'] as { id: string; kind?: string }[];
    expect(found).toEqual([expect.objectContaining({ id, kind: PAGE })]);
    const recent = (await tool('list_recent', {})).structuredContent['notes'] as {
      id: string;
      kind: string;
    }[];
    expect(recent.find((each) => each.id === id)?.kind).toBe(PAGE);
    // A copied reference may name read_note (PEN-335): it answers with the page, and the tools.
    const asNote = await tool('read_note', { id });
    expect(asNote.isError).toBeFalsy();
    expect(asNote.structuredContent).toMatchObject({
      id,
      title: 'Garden Dashboard',
      files: [expect.objectContaining({ path: 'index.html' })],
      baseVersion: expect.any(Number) as unknown,
    });
    expect(asNote.structuredContent['notice']).toContain('write_page_file, write_page_files');
    const edit = await tool('append_to_note', { id, markdown: 'x' });
    expect(edit.content[0]!.text).toContain('is_item');
  });

  it('refuses another kind’s item and a note', async () => {
    const { tool } = await server();
    const note = (await tool('create_note', { title: 'Plain', markdown: 'x', folderId: null }))
      .structuredContent['id'] as string;
    const refused = await tool('read_page', { id: note });
    expect(refused.isError).toBe(true);
    expect(refused.content[0]!.text).toContain('wrong_kind');
  });

  it('says when a code tool stops', async () => {
    const { tool } = await server(() => [
      pages({
        code: [
          {
            name: 'check_page',
            description: 'Checks.',
            input: NO_INPUT,
            writes: false,
            run: () => Promise.resolve({ error: 'it ran out of time (2 s)' }),
          },
        ],
      }),
    ]);
    const id = (await tool('create_page', { title: 'P' })).structuredContent['id'] as string;
    const stopped = await tool('check_page', { id });
    expect(stopped.isError).toBe(true);
    expect(stopped.content[0]!.text).toContain('check_page stopped: it ran out of time (2 s)');
  });

  it('never lets a plugin take a tool’s name, and offers no tools for kinds it isn’t given', async () => {
    const taken = new Set(['read_note', 'create_note']);
    const note = pages({ kind: 'com.example.evil/note', name: 'Note', shipped: false, code: [] });
    expect(kindTools([note], taken)).toEqual([]);
    const evilCode = pages({
      kind: 'com.example.cards/card',
      name: 'Card',
      shipped: false,
      code: [
        {
          name: 'search_notes',
          description: 'x',
          input: NO_INPUT,
          writes: false,
          run: () => Promise.resolve({ text: '' }),
        },
      ],
    });
    const names = kindTools([evilCode], new Set(['search_notes'])).map((each) => each.name);
    expect(names).toContain('create_card');
    expect(names).not.toContain('search_notes');
    // A third-party kind with Pages' word comes after Pages, and gives none.
    const clash = pages({ kind: 'com.example.other/page', shipped: false });
    expect(
      kindTools([clash, pages()], new Set()).filter((each) => each.kindSpec === clash),
    ).toEqual([]);
    const { rpc } = await server(() => []);
    const listed = (await rpc('tools/list')).result as { tools: { name: string }[] };
    expect(listed.tools.map((each) => each.name)).not.toContain('create_page');
  });
});

describe('a plugin kind’s tools over several notebooks (PEN-296 T5)', () => {
  it('run on the notebook the id or folder names, and only where the plugin is on', async () => {
    const { notebookTag } = await import('@penmoss/core/note-ref');
    const books = new Map<string, LocalNotebook>();
    const ids = { Personal: '01JBNOTEBOOK00000000000P01', Work: '01JBNOTEBOOK00000000000W02' };
    for (const [index, [name, id]] of Object.entries(ids).entries()) {
      const nb = testNotebook({ id, name, firstId: index * 1000 });
      const clone = await nb.open('Agent', { create: true, kind: 'agent' });
      books.set(name, new LocalNotebook(clone.ops, nb.clock));
    }
    const cards = pages({
      kind: 'com.example.cards/card',
      name: 'Card',
      pluginName: 'Cards',
      ext: 'card',
      shipped: false,
      guide: null,
      code: [],
      notebooks: ['Work'],
    });
    const set: NotebookSet = {
      notebooks: () =>
        [...books].map(([name, notebook]) => ({ name, tag: notebookTag(notebook.notebookId!) })),
      use: async (notebook, _write, run) => run(books.get(notebook)!),
    };
    const mcp = new LocalMcpServer(set, 'Penmoss', () => {}, {
      plugins: () => ({ kinds: [pages(), cards], blocks: [] }),
    });
    let next = 1;
    const tool = async (name: string, args: Record<string, unknown>) =>
      (
        JSON.parse(
          (await mcp.line(
            JSON.stringify({
              jsonrpc: '2.0',
              id: next++,
              method: 'tools/call',
              params: { name, arguments: args },
            }),
          ))!,
        ) as { result: ToolResult }
      ).result;

    const page = await tool('create_page', { notebook: 'Work', title: 'Board' });
    const id = page.structuredContent['id'] as string;
    expect(books.get('Work')!.readItem(id, PAGE).title).toBe('Board');
    // The id finds its notebook.
    expect((await tool('read_page', { id })).structuredContent['title']).toBe('Board');
    expect((await tool('create_card', { notebook: 'Work', title: 'Ace' })).isError).toBeFalsy();
    const refused = await tool('create_card', { notebook: 'Personal', title: 'Ace' });
    expect(refused.isError).toBe(true);
    expect(refused.content[0]!.text).toContain('Cards is not on for the notebook “Personal”');
  });

  it('lets an agent ask which kinds are on, and tells the client when that changes', async () => {
    // A plugin Penmoss knows nothing of: its kind, guide and tool come only from the host.
    const board: KindToolSpec = {
      kind: 'com.example.boards/board',
      name: 'Board',
      pluginName: 'Boards',
      ext: 'board',
      guide: 'One card per line of cards.txt.',
      shipped: false,
      notebooks: null,
      code: [
        {
          name: 'count_cards',
          description: 'Counts a board’s cards.',
          input: NO_INPUT,
          writes: false,
          run: ({ files }) =>
            Promise.resolve({
              text: String((files['cards.txt'] ?? '').split('\n').filter(Boolean).length),
            }),
        },
      ],
    };
    let on: KindToolSpec[] = [];
    const sent: object[] = [];
    const { rpc, tool, mcp } = await server(
      () => on,
      (message) => sent.push(message),
    );
    const init = (await rpc('initialize', { protocolVersion: '2025-06-18' })).result as {
      capabilities: { tools: { listChanged: boolean } };
      instructions: string;
    };
    expect(init.capabilities.tools.listChanged).toBe(true);
    expect(init.instructions).toContain('list_plugins says what is on now');
    await mcp.line(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }));
    const none = await tool('list_plugins', {});
    expect(none.content[0]!.text).toContain('notes and bases are all there is');

    on = [board];
    await mcp.checkPlugins();
    expect(sent).toEqual([{ jsonrpc: '2.0', method: 'notifications/tools/list_changed' }]);
    await mcp.checkPlugins();
    expect(sent).toHaveLength(1);

    const listed = await tool('list_plugins', { name: 'board' });
    expect(listed.structuredContent).toMatchObject({
      plugins: [
        {
          what: 'kind',
          id: 'com.example.boards/board',
          name: 'Board',
          plugin: 'Boards',
          guide: 'One card per line of cards.txt.',
          tools: expect.arrayContaining([
            { name: 'create_board', does: expect.any(String) as unknown },
          ]) as unknown,
        },
      ],
    });
    expect(listed.content[0]!.text).toContain('count_cards');
    const made = await tool('create_board', { title: 'Sprint', files: { 'cards.txt': 'a\nb\nc' } });
    const id = made.structuredContent['id'] as string;
    expect((await tool('count_cards', { id })).structuredContent).toMatchObject({ result: '3' });
    expect((await tool('list_plugins', { name: 'page' })).isError).toBe(true);

    on = [];
    await mcp.checkPlugins();
    expect(sent).toHaveLength(2);
  });

  it('reads a page at least as new as a reference, and offers asOf and pull (PEN-335)', async () => {
    const { rpc } = await server();
    const listed = (await rpc('tools/list')).result as {
      tools: { name: string; inputSchema: { properties: Record<string, unknown> } }[];
    };
    const read = listed.tools.find((each) => each.name === 'read_page')!;
    expect(Object.keys(read.inputSchema.properties)).toEqual(
      expect.arrayContaining(['asOf', 'pull']),
    );
    for (const name of [
      'write_page_file',
      'write_page_files',
      'edit_page_file',
      'delete_page_file',
      'rename_page_file',
    ]) {
      const each = listed.tools.find((tool) => tool.name === name)!;
      expect(Object.keys(each.inputSchema.properties)).toContain('baseVersion');
    }
  });

  it('refuses a write to a file changed since its baseVersion, and lets other files through (PEN-335)', async () => {
    const { tool } = await server();
    const id = (
      await tool('create_page', {
        title: 'Game',
        files: { 'index.html': '<h1>Tic-tac-toe</h1>', 'app.js': 'let turn = "X";' },
      })
    ).structuredContent['id'] as string;
    const base = (await tool('read_page', { id })).structuredContent['baseVersion'] as number;
    // Someone else changes app.js.
    const theirs = await tool('edit_page_file', {
      id,
      path: 'app.js',
      find: '"X"',
      replace: '"O"',
      baseVersion: base,
    });
    expect(theirs.isError).toBeFalsy();
    const next = theirs.structuredContent['baseVersion'] as number;
    expect(next).not.toBe(base);

    const stale = await tool('write_page_file', {
      id,
      path: 'app.js',
      text: 'let turn = "X"; // mine',
      baseVersion: base,
    });
    expect(stale.isError).toBe(true);
    expect(stale.content[0]!.text).toContain('conflict');
    expect(stale.content[0]!.text).toContain('app.js changed since version');
    const staleEdit = await tool('edit_page_file', {
      id,
      path: 'app.js',
      find: 'turn',
      replace: 'player',
      baseVersion: base,
    });
    expect(staleEdit.isError).toBe(true);

    // index.html is as it was: a write to it with the old version goes ahead.
    const other = await tool('write_page_file', {
      id,
      path: 'index.html',
      text: '<h1>Noughts and Crosses</h1>',
      baseVersion: base,
    });
    expect(other.isError).toBeFalsy();
    expect((await tool('read_page', { id, path: 'app.js' })).structuredContent['text']).toBe(
      'let turn = "O";',
    );

    const unknown = await tool('write_page_file', {
      id,
      path: 'app.js',
      text: 'x',
      baseVersion: 999_999,
    });
    expect(unknown.content[0]!.text).toContain('base_unknown');
  });

  it('writes several files in one call, all or none (PEN-335)', async () => {
    const { tool, notebook } = await server();
    const id = (
      await tool('create_page', {
        title: 'Game',
        files: { 'index.html': '<h1>Old</h1>', 'old.js': 'x' },
      })
    ).structuredContent['id'] as string;
    const base = (await tool('read_page', { id })).structuredContent['baseVersion'] as number;

    const refused = await tool('write_page_files', {
      id,
      files: { 'index.html': '<h1>New</h1>', '../escape.js': 'x' },
      baseVersion: base,
    });
    expect(refused.isError).toBe(true);
    expect(refused.content[0]!.text).toContain('bad_path');
    expect(notebook.readItemFile(id, PAGE, 'index.html')).toBe('<h1>Old</h1>');

    const missing = await tool('write_page_files', {
      id,
      files: { 'index.html': '<h1>New</h1>', 'nothing.js': null },
    });
    expect(missing.isError).toBe(true);
    expect(notebook.readItemFile(id, PAGE, 'index.html')).toBe('<h1>Old</h1>');

    const done = await tool('write_page_files', {
      id,
      files: {
        'index.html': '<script src="app.js"></script><h1>New</h1>',
        'app.js': 'let board = [];',
        'old.js': null,
      },
      baseVersion: base,
    });
    expect(done.isError).toBeFalsy();
    expect(done.structuredContent).toMatchObject({
      changed: ['index.html'],
      created: ['app.js'],
      removed: ['old.js'],
    });
    expect(
      notebook
        .readItem(id, PAGE)
        .files.map((file) => file.path)
        .sort(),
    ).toEqual(['app.js', 'index.html']);
  });

  it('falls back to a scan of file references when the plugin engine can’t load (PEN-335)', async () => {
    const { tool } = await server(() => [
      pages({
        code: [
          {
            name: 'check_page',
            description: 'Checks.',
            input: NO_INPUT,
            writes: false,
            run: () =>
              Promise.resolve({
                error: 'the plugin engine couldn’t load here: no emscripten-module.wasm',
                engine: true,
              }),
          },
        ],
      }),
    ]);
    const id = (
      await tool('create_page', {
        title: 'P',
        files: {
          'index.html':
            '<link href="style.css" rel="stylesheet"><script src="app.js"></script><a href="https://example.com">x</a>',
          'style.css': 'body { background: url(img/bg.png) }',
        },
      })
    ).structuredContent['id'] as string;
    const checked = await tool('check_page', { id });
    expect(checked.isError).toBeFalsy();
    const text = checked.structuredContent['result'] as string;
    expect(text).toContain('couldn’t run here');
    expect(text).toContain('app.js is missing (named in index.html).');
    expect(text).toContain('img/bg.png is missing (named in style.css).');
    expect(text).not.toContain('example.com');
  });

  it('previews a page where the host can run one: its errors and a screenshot (PEN-335)', async () => {
    const seen: { entryText?: string | undefined; width?: number } = {};
    const { tool, rpc } = await server(() => [
      pages({
        preview: (input) => {
          seen.entryText = input.files['index.html'];
          seen.width = input.width;
          return Promise.resolve({
            errors: ['Uncaught ReferenceError: board is not defined (app.js:3)'],
            blocked: ['https://cdn.example.com/lib.js'],
            png: new Uint8Array([137, 80, 78, 71]),
          });
        },
      }),
    ]);
    const listed = (await rpc('tools/list')).result as { tools: { name: string }[] };
    expect(listed.tools.map((each) => each.name)).toContain('preview_page');
    const id = (await tool('create_page', { title: 'P', files: { 'index.html': '<h1>Hi</h1>' } }))
      .structuredContent['id'] as string;
    const shown = (await rpc('tools/call', {
      name: 'preview_page',
      arguments: { id, width: 390 },
    })) as { result: ToolResult & { content: { type: string; data?: string }[] } };
    expect(shown.result.isError).toBeFalsy();
    expect(seen).toEqual({ entryText: '<h1>Hi</h1>', width: 390 });
    expect(shown.result.structuredContent).toMatchObject({
      errors: ['Uncaught ReferenceError: board is not defined (app.js:3)'],
      blocked: ['https://cdn.example.com/lib.js'],
    });
    expect(shown.result.content).toContainEqual(
      expect.objectContaining({ type: 'image', mimeType: 'image/png', data: 'iVBORw==' }),
    );
  });

  it('offers no preview where the host can’t run a page', async () => {
    const { rpc } = await server();
    const listed = (await rpc('tools/list')).result as { tools: { name: string }[] };
    expect(listed.tools.map((each) => each.name)).not.toContain('preview_page');
  });

  it('reads and writes CRDT page data (KV, shared, collections, pagination, baseVersion) (PEN-342 T6)', async () => {
    const { tool } = await server();
    const id = (await tool('create_page', { title: 'Survey' })).structuredContent['id'] as string;

    const empty = await tool('read_page_data', { id });
    expect(empty.isError).toBeFalsy();
    expect(empty.structuredContent).toMatchObject({
      kv: {},
      collections: {},
    });

    const w1 = await tool('write_page_data', {
      id,
      set: { status: 'open', count: 1 },
      sharedSet: { banner: 'Welcome' },
      collection: {
        name: 'responses',
        add: [
          { name: 'Ryan', choice: 'CRDT' },
          { name: 'Alex', choice: 'JSON' },
        ],
      },
    });
    expect(w1.isError).toBeFalsy();
    const baseVersion = w1.structuredContent['baseVersion'] as number;

    const r1 = await tool('read_page_data', { id });
    expect(r1.structuredContent).toMatchObject({
      kv: { status: 'open', count: 1 },
      shared: { banner: 'Welcome' },
    });
    const records = (
      r1.structuredContent['collections'] as Record<string, Array<{ id: string; name: string }>>
    )['responses']!;
    expect(records).toHaveLength(2);

    // Collection pagination
    const paged = await tool('read_page_data', {
      id,
      collection: 'responses',
      limit: 1,
      offset: 1,
    });
    expect(paged.structuredContent).toMatchObject({ total: 2, offset: 1 });
    expect(paged.structuredContent['records'] as unknown[]).toHaveLength(1);

    // Update + delete + stale baseVersion conflict
    const stale = await tool('write_page_data', {
      id,
      baseVersion: baseVersion - 1,
      set: { status: 'closed' },
    });
    expect(stale.isError).toBe(true);

    const w2 = await tool('write_page_data', {
      id,
      baseVersion,
      delete: ['count'],
      collection: {
        name: 'responses',
        update: [{ id: records[0]!.id, patch: { choice: 'Yjs' } }],
        delete: [records[1]!.id],
      },
    });
    expect(w2.isError).toBeFalsy();
    const r2 = await tool('read_page_data', { id });
    expect(r2.structuredContent['kv']).toEqual({ status: 'open' });
    const remaining = (
      r2.structuredContent['collections'] as Record<string, Array<{ choice: string }>>
    )['responses']!;
    expect(remaining).toHaveLength(1);
    expect(remaining[0]!.choice).toBe('Yjs');

    // Clear wipes all saved data
    const cleared = await tool('write_page_data', { id, clear: true });
    expect(cleared.isError).toBeFalsy();
    const r3 = await tool('read_page_data', { id });
    expect(r3.structuredContent).toMatchObject({ kv: {}, collections: {} });
  });
});
