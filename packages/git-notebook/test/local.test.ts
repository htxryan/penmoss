/**
 * The notes API on this device (T50 G2): `LocalNotebook`, which the CLI's `--notebook`, Android's
 * engine page and the local MCP server's tools call, over a notebook in memory. Shapes and codes are
 * the server's.
 */
import { commentToolDefinitions, toolDefinitions } from '../src/local/tools';
import { MAX_ATTACHMENT_BYTES } from '@penmoss/core/attachments';
import { periodicNoteId } from '@penmoss/core/periodic';
import { describe, expect, it } from 'vitest';
import { PhotonImage } from '@cf-wasm/photon';
import { toBase64 } from '@penmoss/core/base64';
import { usePictures } from '../src/local/pictures';
import { LocalError, LocalMcpServer, localTools, LocalNotebook } from '../src/local';
import { setTagDescription } from '@penmoss/model/workspace';
import { noteTextHash, setAiDescription, setHandDescription } from '@penmoss/model/description';
import { NOTEBOOK_ID, testNotebook } from './support/notebooks';

// The CLI and the relay hand Photon to read_attachment (A1784).
usePictures(() => import('@cf-wasm/photon'));

/** A `tools/call` result, as the MCP server answers it. */
interface ToolResult {
  isError?: boolean;
  content: { type: string; text: string }[];
  structuredContent: Record<string, unknown>;
}

async function setup() {
  const nb = testNotebook();
  const clone = await nb.open('Agent', { create: true, kind: 'agent' });
  const notebook = new LocalNotebook(clone.ops, nb.clock);
  return { nb, clone, notebook };
}

/** The `LocalError` `run` throws: its status, code and details, as a caller sees them. */
async function refusal(run: () => unknown) {
  try {
    await run();
  } catch (error) {
    if (error instanceof LocalError) return error;
    throw error;
  }
  throw new Error('expected a refusal');
}

const note = (title: string, markdown = 'x', tags: string[] = []) => ({
  title,
  markdown,
  tags,
  folderId: null,
});

describe('the notes API, locally', () => {
  it('creates, finds, reads and edits notes as the server does', async () => {
    const { notebook, nb, clone } = await setup();
    const made = notebook.create(
      note('Garden plan', '## Beds\n\nTomatoes\n\n## Log\n', ['garden']),
      'k1',
      24 * 60 * 60_000,
    );
    expect(made.status).toBe(201);
    expect(made.reply).toMatchObject({
      id: expect.any(String) as string,
      changed: true,
      baseVersion: expect.any(Number) as number,
      version: null,
    });
    expect(made.reply.summary).toMatch(/^Created · \+\d+ −0 lines?$/);
    const again = notebook.create(note('Garden plan', 'other'), 'k1', 24 * 60 * 60_000);
    expect(again.status).toBe(200);
    expect(again.reply).toMatchObject({ id: made.reply.id, changed: false });
    const id = made.reply.id;

    const found = notebook.listNotes({ title: 'garden PLAN', limit: 21 });
    expect(found.notes.map((n) => n.id)).toEqual([id]);
    expect(found.notes[0]).toMatchObject({
      title: 'Garden plan',
      kind: 'note',
      tags: ['garden'],
      excerpt: 'Beds Tomatoes Log',
    });

    const content = notebook.content(id);
    expect(content).toMatchObject({
      id,
      title: 'Garden plan',
      tags: ['garden'],
      headings: ['## Beds', '## Log'],
      deleted: false,
    });
    expect(content.markdown).toMatch(new RegExp(`^---\\nid: ${id}\\ntitle: Garden plan\\n`));
    expect(content.body).toBe('## Beds\n\nTomatoes\n\n## Log\n');
    const base = content.baseVersion;

    const appended = notebook.edit(
      id,
      { op: 'append', markdown: '- watered', heading: 'Log' },
      null,
    );
    expect(appended).toMatchObject({
      id,
      changed: true,
      summary: 'Added to “Log” · +1 −0 line',
    });
    // The section changed since `base`: refused, with the text as it is now.
    const stale = await refusal(() =>
      notebook.edit(id, { op: 'section', heading: 'Log', markdown: 'new', mode: 'replace' }, base),
    );
    expect(stale).toMatchObject({
      status: 409,
      code: 'conflict',
      details: { current: expect.stringContaining('- watered') as string },
    });
    // Beds did not change since `base`: allowed.
    const beds = notebook.edit(
      id,
      { op: 'section', heading: 'Beds', markdown: 'Peppers', mode: 'replace' },
      base,
    );
    expect(beds.changed).toBe(true);
    expect(
      (
        await refusal(() =>
          notebook.edit(
            id,
            { op: 'section', heading: 'Beds', markdown: 'x', mode: 'replace' },
            999,
          ),
        )
      ).code,
    ).toBe('base_unknown');
    const missing = await refusal(() =>
      notebook.edit(
        id,
        { op: 'section', heading: 'Nope', markdown: 'x', mode: 'replace' },
        beds.baseVersion,
      ),
    );
    expect(missing).toMatchObject({
      code: 'heading_not_found',
      details: { headings: ['## Beds', '## Log'] },
    });
    const twice = notebook.edit(id, { op: 'append', markdown: '- watered' }, null);
    const ambiguous = await refusal(() =>
      notebook.edit(
        id,
        { op: 'replace', find: 'watered', replace: 'fed', all: false, scope: 'text' },
        twice.baseVersion,
      ),
    );
    expect(ambiguous.code).toBe('text_ambiguous');
    const all = notebook.edit(
      id,
      { op: 'replace', find: 'watered', replace: 'fed', all: true, scope: 'text' },
      twice.baseVersion,
    );
    expect(all).toMatchObject({ changed: true });
    const tagged = notebook.edit(
      id,
      { op: 'tag', add: ['projects/2027'], remove: ['garden'] },
      null,
    );
    expect(tagged.changed).toBe(true);
    expect(notebook.content(id).tags).toEqual(['projects/2027']);
    // Everything is in the docs the next sync commits.
    await clone.engine.sync();
    expect(nb.rendered().get('Garden plan.md')).toContain('- fed');
  });

  it('moves, trashes and restores notes; folders and their preconditions', async () => {
    const { notebook } = await setup();
    const id = notebook.create(note('Plan')).reply.id;
    const folderId = '01JBAAAAAA0000000000000001';
    expect(notebook.createFolder({ id: folderId, name: 'Projects', parentId: null }).status).toBe(
      201,
    );
    expect(notebook.createFolder({ id: folderId, name: 'Projects', parentId: null }).status).toBe(
      200,
    );
    expect(
      notebook.createFolder({
        id: '01JBAAAAAA0000000000000002',
        name: 'projects',
        parentId: null,
        reuseName: true,
      }).folder.id,
    ).toBe(folderId);
    expect(notebook.move(id, folderId)).toEqual({ id, folderId });
    expect(notebook.listFolder({ path: 'projects' })).toMatchObject({
      folder: { id: folderId, name: 'Projects', path: 'Projects' },
      notes: [{ id, title: 'Plan' }],
    });
    expect((await refusal(() => notebook.listFolder({ path: 'nope' }))).code).toBe(
      'folder_not_found',
    );
    expect(
      (
        await refusal(() =>
          notebook.patchFolder(folderId, { name: 'Work', expectedName: 'Elsewhere' }),
        )
      ).code,
    ).toBe('folder_changed');
    expect(
      notebook.patchFolder(folderId, { name: 'Work', expectedName: 'Projects' }),
    ).toMatchObject({ id: folderId, name: 'Work' });
    expect(notebook.patchFolder(folderId, { sortMode: 'alpha' }).sortMode).toBe('alpha');
    expect(notebook.patchRoot('modified')).toEqual({ sortMode: 'modified' });

    const trashed = notebook.trash(id);
    expect(trashed).toMatchObject({ id, inTrash: true, alreadyInTrash: false, folderId });
    expect(trashed.deletedAt).toMatch(/^\d{4}-\d{2}-\d{2}T/);
    expect(notebook.trash(id).alreadyInTrash).toBe(true);
    expect(
      (await refusal(() => notebook.edit(id, { op: 'append', markdown: 'x' }, null))).code,
    ).toBe('in_trash');
    expect(notebook.listNotes({ title: 'Plan' }).notes).toEqual([]);
    expect(notebook.restore(id)).toEqual({ id, restored: true, folderId });
    expect(notebook.deleteFolder(folderId)).toEqual({ id: folderId, deleted: true, inTrash: true });
    expect(notebook.deleteFolder(folderId).deleted).toBe(false);
    expect(notebook.content(id).id).toBe(id);
    expect((await refusal(() => notebook.content('01JBNOPE000000000000000000'))).status).toBe(404);
  });

  it('merges a folder into one of its name, its subfolders too, and removes it (PEN-311 item 10)', async () => {
    const { notebook } = await setup();
    const there = '01JBAAAAAA0000000000000010';
    const moving = '01JBAAAAAA0000000000000011';
    const thereSub = '01JBAAAAAA0000000000000012';
    const movingSub = '01JBAAAAAA0000000000000013';
    const other = '01JBAAAAAA0000000000000014';
    notebook.createFolder({ id: there, name: 'Work', parentId: null });
    notebook.createFolder({ id: moving, name: 'Work 2', parentId: null });
    notebook.createFolder({ id: thereSub, name: 'Plans', parentId: there });
    notebook.createFolder({ id: movingSub, name: 'plans', parentId: moving });
    notebook.createFolder({ id: other, name: 'Old', parentId: moving });
    const a = notebook.create(note('A')).reply.id;
    const b = notebook.create(note('B')).reply.id;
    notebook.move(a, moving);
    notebook.move(b, movingSub);
    expect(notebook.mergeFolder(moving, there)).toEqual({ merged: true });
    expect(notebook.listFolder({ path: 'work' }).notes).toMatchObject([{ id: a }]);
    expect(notebook.listFolder({ path: 'work/plans' }).notes).toMatchObject([{ id: b }]);
    expect(notebook.listFolder({ path: 'work/old' }).folder).toMatchObject({ id: other });
    expect(notebook.mergeFolder(moving, there)).toEqual({ merged: false });
  });

  it('adds and removes a tag on several notes, leaving those that need nothing (PEN-311 item 1)', async () => {
    const { notebook } = await setup();
    const one = notebook.create(note('One')).reply.id;
    const two = notebook.create(note('Two')).reply.id;
    expect(notebook.tagNotes([one], 'work', true)).toEqual({ notes: [one] });
    expect(notebook.tagNotes([one, two, '01JBNOPE000000000000000000'], 'work', true)).toEqual({
      notes: [two],
    });
    expect(
      notebook
        .tagged('work')
        .notes.map((each) => each.id)
        .sort(),
    ).toEqual([one, two].sort());
    expect(notebook.tagNotes([one, two], '#work', false)).toEqual({ notes: [one, two] });
    expect(notebook.tagged('work').notes).toEqual([]);
  });

  it('moves a folder to Trash with its notes, and restoring it brings them back (PEN-311 item 5)', async () => {
    const { notebook } = await setup();
    const folderId = '01JBAAAAAA0000000000000003';
    notebook.createFolder({ id: folderId, name: 'Old', parentId: null });
    const id = notebook.create(note('Kept')).reply.id;
    notebook.move(id, folderId);
    expect(notebook.deleteFolder(folderId, [id, '01JBNOPE000000000000000000'])).toMatchObject({
      deleted: true,
    });
    expect(notebook.listNotes({ title: 'Kept' }).notes).toEqual([]);
    expect(notebook.ops.restoreFolder(folderId)).toMatchObject({
      restored: true,
      trashedNotes: [id],
    });
    expect(notebook.listNotes({ title: 'Kept' }).notes).toMatchObject([{ id }]);
    expect(notebook.listFolder({ path: 'old' }).notes).toMatchObject([{ id }]);
  });

  it('gets the notebook’s own daily note, from its template and with a salted id (A820, A827)', async () => {
    const { notebook } = await setup();
    expect(
      notebook.changeSettings({
        set: { 'template.daily': '## Plan\n\n## Log\n' },
        base: { 'template.daily': null },
      }),
    ).toMatchObject({ settings: { 'template.daily': '## Plan\n\n## Log\n' }, changed: true });
    const day = notebook.daily({ period: 'daily', date: '2026-10-29' });
    expect(day).toMatchObject({
      kind: 'daily',
      date: '2026-10-29',
      timeZone: 'America/Chicago',
      created: true,
      headings: ['## Plan', '## Log'],
    });
    expect(day.id).toBe(periodicNoteId('daily', '2026-10-29', NOTEBOOK_ID));
    expect(notebook.daily({ period: 'daily', date: '2026-10-29' }).created).toBe(false);
    expect(notebook.daily({ period: 'weekly', date: '2026-10-29' })).toMatchObject({
      kind: 'weekly',
      week: '2026-W44',
    });
    expect(notebook.listFolder({ path: 'Journal/2026/10' }).notes.map((n) => n.id)).toEqual([
      day.id,
    ]);
  });

  it('keeps only the notebook’s settings, and refuses a change made since its base', async () => {
    const { notebook } = await setup();
    expect(notebook.settings()).toEqual({ settings: {} });
    const change = (set: Record<string, unknown>, base: Record<string, unknown>) =>
      refusal(() => notebook.changeSettings({ set, base }));
    expect((await change({ 'theme.mode': 'dark' }, { 'theme.mode': null })).code).toBe(
      'setting_not_allowed',
    );
    expect((await change({ timeZone: 'Mars/Base' }, { timeZone: null })).code).toBe(
      'invalid_setting',
    );
    notebook.changeSettings({ set: { timeZone: 'Europe/Paris' }, base: { timeZone: null } });
    // Its badge is its own (A1504), so a phone's change is kept (PEN-311 item 4).
    const book = { kind: 'icon', value: 'lucide:book' };
    notebook.changeSettings({
      set: { 'badge.glyph': book, 'badge.color': '#2f6f4f' },
      base: { 'badge.glyph': null, 'badge.color': null },
    });
    expect(notebook.settings().settings).toMatchObject({
      'badge.glyph': book,
      'badge.color': '#2f6f4f',
    });
    // A glyph is a kind and a value, compared by what it says: the phone reads its base from JSON.
    const letter = { kind: 'letter', value: 'Q' };
    expect(
      notebook.changeSettings({
        set: { 'badge.glyph': letter },
        base: { 'badge.glyph': { ...book } },
      }),
    ).toMatchObject({ changed: true });
    expect(
      notebook.changeSettings({
        set: { 'badge.glyph': { ...letter } },
        base: { 'badge.glyph': { ...letter } },
      }),
    ).toMatchObject({ changed: false });
    for (const wrong of [
      'icon:book',
      { kind: 'word', value: 'Q' },
      { kind: 'letter', value: '' },
    ]) {
      expect((await change({ 'badge.glyph': wrong }, { 'badge.glyph': letter })).code).toBe(
        'invalid_setting',
      );
    }
    expect(await change({ 'badge.glyph': null }, { 'badge.glyph': book })).toMatchObject({
      code: 'setting_changed',
    });
    // The graph's view is its own too (PEN-379, "sync per notebook"), up to 20,000 characters.
    const view = JSON.stringify({
      query: 'path:Garden',
      colourGroups: [{ query: 'q', colour: 1 }],
    });
    notebook.changeSettings({ set: { 'graph.view': view }, base: { 'graph.view': null } });
    expect(notebook.settings().settings['graph.view']).toBe(view);
    expect((await change({ 'graph.view': 'x'.repeat(20_001) }, { 'graph.view': view })).code).toBe(
      'invalid_setting',
    );
    expect(await change({ timeZone: 'Asia/Tokyo' }, { timeZone: null })).toMatchObject({
      status: 409,
      code: 'setting_changed',
    });
  });

  it('takes a time zone whose base is the default a notebook with none reports', async () => {
    const { notebook } = await setup();
    notebook.changeSettings({
      set: { timeZone: 'Asia/Tokyo' },
      base: { timeZone: 'America/Chicago' },
    });
    expect(notebook.settings()).toEqual({ settings: { timeZone: 'Asia/Tokyo' } });
    const stale = await refusal(() =>
      notebook.changeSettings({
        set: { timeZone: 'Europe/Paris' },
        base: { timeZone: 'America/Chicago' },
      }),
    );
    expect(stale.status).toBe(409);
  });

  it('gives the graph every match and its unresolved links and attachments (PEN-379)', async () => {
    const { notebook } = await setup();
    for (let i = 0; i < 60; i++) notebook.create(note(`Bed ${i}`, 'Raised bed'));
    const plan = notebook.create(
      note(
        'Plan',
        `See [[Bed 1]] and [[Greenhouse]].\n\n![Beds](attachments/${'ab'.repeat(32)}.png)\n`,
      ),
    );
    const words = async (every: boolean) =>
      (await notebook.search({ q: 'raised', mode: 'full-text', every })).results.length;
    // A page of results for agents; every match for the graph.
    expect(await words(false)).toBe(10);
    expect(await words(true)).toBe(60);
    const extras = notebook.graphExtras().notes;
    expect(extras).toEqual([
      {
        id: plan.reply.id,
        unresolved: ['Greenhouse'],
        attachments: [{ path: `attachments/${'ab'.repeat(32)}.png`, name: 'Beds' }],
      },
    ]);
  });

  it('searches words only: hybrid falls back with a notice, semantic is refused (A101)', async () => {
    const { notebook } = await setup();
    notebook.create(note('Proxmox upgrade', 'Upgrade the cluster to 9.1', ['homelab']));
    notebook.create(note('Shopping', 'Milk and eggs'));
    const search = (mode: string, tag: string | null = null) =>
      notebook.search({
        q: 'cluster',
        mode,
        limit: 10,
        tag,
        folderId: null,
        after: null,
        before: null,
      });
    const hybrid = await search('hybrid');
    expect(hybrid.mode).toBe('full-text');
    expect(hybrid.notice).toMatch(/words only/);
    expect(hybrid.results.map((r) => r.title)).toEqual(['Proxmox upgrade']);
    expect(hybrid.results[0]!.snippet).toContain('\u0002cluster\u0003');
    expect((await search('full-text', 'homelab')).results).toHaveLength(1);
    expect((await search('full-text', 'other')).results).toHaveLength(0);
    expect(await refusal(() => search('semantic'))).toMatchObject({
      status: 422,
      code: 'semantic_unavailable',
    });
    expect(notebook.tags()).toEqual({ tags: [{ name: 'homelab', notes: 1 }] });
    expect(notebook.tagged('homelab').notes).toHaveLength(1);
    expect(notebook.renameTag({ from: 'homelab', to: 'lab' }).notes).toHaveLength(1);
    expect(notebook.tags()).toEqual({ tags: [{ name: 'lab', notes: 1 }] });
  });

  it('lists the notes filters pass when nothing is typed, for someone at Search', async () => {
    const { notebook } = await setup();
    for (let i = 0; i < 60; i++) notebook.create(note(`Bed ${i}`, 'Raised', ['garden']));
    notebook.create(note('Shopping', 'Milk and eggs'));
    const browse = (tag: string | null, typing: boolean) =>
      notebook.search({
        q: '',
        mode: 'full-text',
        limit: 200,
        tag,
        folderId: null,
        after: null,
        before: null,
        typing,
      });
    expect((await browse('garden', true)).results).toHaveLength(60);
    expect((await browse('other', true)).results).toHaveLength(0);
    // Nothing to find at all, or an agent's empty question: still refused.
    expect(await refusal(() => browse(null, true))).toMatchObject({ status: 400 });
    expect(await refusal(() => browse('garden', false))).toMatchObject({ status: 400 });
  });

  it('keeps attachments for the next sync, which commits them (A828)', async () => {
    const { notebook, clone, nb } = await setup();
    const id = notebook.create(note('Pic', '## Photos\n')).reply.id;
    const png = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);
    const data = Buffer.from(png).toString('base64');
    const attached = await notebook.attach({
      id,
      name: 'bed.png',
      data,
      alt: 'Bed',
      heading: 'Photos',
    });
    expect(attached).toMatchObject({
      id,
      contentType: 'image/png',
      added: true,
      markdown: expect.stringMatching(/^!\[Bed\]\(attachments\/[0-9a-f]{64}\.png\)$/) as string,
    });
    expect((await notebook.attach({ id, name: 'bed.png', data })).added).toBe(false);
    await clone.engine.sync();
    expect(nb.files()).toContain(attached.path);
  });
});

describe('the local MCP server', () => {
  async function server() {
    const ctx = await setup();
    let saves = 0;
    const mcp = new LocalMcpServer(
      {
        use: async (write, run) => {
          const out = await run(ctx.notebook);
          if (write) saves++;
          return out;
        },
      },
      'work',
    );
    let next = 1;
    const rpc = async (method: string, params?: unknown) => {
      const reply = await mcp.line(
        JSON.stringify({ jsonrpc: '2.0', id: next++, method, ...(params ? { params } : {}) }),
      );
      return JSON.parse(reply!) as { result?: unknown; error?: { code: number; message: string } };
    };
    const tool = async (name: string, args: Record<string, unknown>) =>
      (await rpc('tools/call', { name, arguments: args })).result as ToolResult;
    return { ...ctx, mcp, rpc, tool, saves: () => saves };
  }

  it('creates, reads, sets and removes custom properties, and writes them in the file (PEN-208)', async () => {
    const { tool, nb, clone, notebook } = await server();
    const made = await tool('create_note', {
      title: 'Overstory',
      markdown: '---\nauthor: Richard Powers\n---\nRead it.\n',
      properties: { rating: 4, genre: ['fiction'] },
    });
    expect(made.isError).toBeFalsy();
    const id = made.structuredContent['id'] as string;
    const read = await tool('read_note', { id });
    expect(read.structuredContent['properties']).toEqual({
      author: 'Richard Powers',
      rating: 4,
      genre: ['fiction'],
    });
    const set = await tool('set_properties', {
      id,
      properties: { rating: 5, author: null, finished: '2026-11-28' },
    });
    expect(set.isError).toBeFalsy();
    expect((await tool('read_note', { id })).structuredContent['properties']).toEqual({
      rating: 5,
      genre: ['fiction'],
      finished: '2026-11-28',
    });
    const own = await tool('set_properties', { id, properties: { created: '2020-01-01' } });
    expect(own.isError).toBe(true);
    const refused = await tool('create_note', { markdown: '---\nid: X\n---\n' });
    expect(refused.isError).toBe(true);
    await clone.engine.sync();
    const file = new TextDecoder().decode(nb.remote.read(nb.head()!, 'Overstory.md')!);
    expect(file).toContain('\nrating: 5\ngenre: [fiction]\nfinished: 2026-11-28\n---\n');
    // The names the notebook's notes use, for Android's Add Property… (PEN-208 T3).
    await tool('create_note', { title: 'Bewilderment', properties: { rating: '5 stars' } });
    await tool('create_note', { title: 'Orfeo', properties: { rating: 3 } });
    expect(notebook.propertyNames()).toEqual({
      properties: [
        { name: 'finished', type: 'date', notes: 1 },
        { name: 'genre', type: 'list', notes: 1 },
        { name: 'rating', type: 'number', notes: 3 },
      ],
    });
  });

  it('gives a property a type and options, renames and clears them in every note (PEN-267)', async () => {
    const { tool, nb, clone } = await server();
    const make = async (title: string, status: string) =>
      (await tool('create_note', { title, properties: { status } })).structuredContent[
        'id'
      ] as string;
    const overstory = await make('Overstory', 'Reading');
    const earthsea = await make('Earthsea', 'To Read');
    // Made a Select: the values its notes hold become its options.
    const typed = await tool('set_property_schema', { name: 'status', type: 'select' });
    expect(typed.isError).toBeFalsy();
    const schema = async () =>
      (await tool('get_property_schema', {})).structuredContent['properties'] as unknown[];
    expect(await schema()).toEqual([
      {
        name: 'status',
        type: 'select',
        options: [
          { value: 'Reading', colour: 'moss', notes: 1 },
          { value: 'To Read', colour: 'teal', notes: 1 },
        ],
      },
    ]);
    // A value set that isn't an option yet becomes one.
    await tool('set_properties', { id: earthsea, properties: { status: 'Finished' } });
    expect(((await schema())[0] as { options: unknown[] }).options).toHaveLength(3);
    // New options in order: Reading renamed, To Read left out (no note holds it now).
    const set = await tool('set_property_schema', {
      name: 'status',
      type: 'select',
      options: [{ value: 'Finished', colour: 'blue' }, { value: 'In Progress' }],
      renames: { Reading: 'In Progress' },
    });
    expect(set.structuredContent).toMatchObject({ notes: [overstory] });
    expect((await tool('read_note', { id: overstory })).structuredContent['properties']).toEqual({
      status: 'In Progress',
    });
    // Leaving Finished out clears it from Earthsea, which keeps the property, empty.
    await tool('set_property_schema', {
      name: 'status',
      type: 'select',
      options: [{ value: 'In Progress' }],
    });
    expect((await tool('read_note', { id: earthsea })).structuredContent['properties']).toEqual({
      status: null,
    });
    // Bad input is said, and changes nothing.
    const bad = await tool('set_property_schema', {
      name: 'status',
      type: 'select',
      options: [{ value: 'A' }, { value: 'a' }],
    });
    expect(bad.isError).toBe(true);
    expect(bad.content[0]!.text).toContain('“a” is in options twice');
    const colour = await tool('set_property_schema', {
      name: 'status',
      type: 'select',
      options: [{ value: 'A', colour: 'pink' }],
    });
    expect(colour.isError).toBe(true);
    // The file holds the Select as text; Obsidian reads it as Text.
    await clone.engine.sync();
    const file = new TextDecoder().decode(nb.remote.read(nb.head()!, 'Overstory.md')!);
    expect(file).toContain('\nstatus: In Progress\n---\n');
    // No type: the name leaves the schema.
    await tool('set_property_schema', { name: 'status', type: null });
    expect(await schema()).toEqual([]);
  });

  it("lists the remote server's tools and schemas, minus the documented absences", async () => {
    const { rpc } = await server();
    const init = await rpc('initialize', {
      protocolVersion: '2025-06-18',
      capabilities: {},
      clientInfo: { name: 't', version: '1' },
    });
    expect(init.result).toMatchObject({
      protocolVersion: '2025-06-18',
      capabilities: { tools: {} },
      serverInfo: { name: 'penmoss-notebook' },
    });
    const { tools } = (await rpc('tools/list')).result as {
      tools: Array<{ name: string; inputSchema: unknown; annotations: unknown }>;
    };
    const shared = [...toolDefinitions(), ...commentToolDefinitions()];
    expect(tools.map((tool) => tool.name)).toEqual(shared.map((tool) => tool.name));
    for (const tool of tools) {
      const same = shared.find((each) => each.name === tool.name)!;
      expect(tool.inputSchema).toEqual(same.inputSchema);
      expect(tool.annotations).toEqual(same.annotations);
    }
    // G6 (A858): the four history tools are here now; T60 (A1064): the five comment tools too.
    // PEN-68: describe_tags. PEN-216: delete_tag. PEN-217: duplicate_note, copy_note, copy_folder.
    // PEN-267: get_property_schema, set_property_schema. PEN-280: read_attachment.
    // Keys: list_key_conflicts, set_note_key, set_folder_keys, migrate_folder_keys.
    // PEN-377: list_properties, rename_property, delete_property.
    // PEN-363: list_templates. PEN-373: merge_notes, random_note.
    // PEN-214: list_tasks, toggle_task. PEN-434: set_task_due.
    expect(localTools().length).toBe(60);
    expect((await rpc('nope/nope')).error!.code).toBe(-32601);
    for (const name of ['constructor', 'toString', '__proto__', 'hasOwnProperty']) {
      const reply = await rpc('tools/call', { name, arguments: {} });
      expect(reply.error?.message).toBe(`Unknown tool: ${name}`);
    }
    expect(
      await (async () =>
        (await server()).mcp.line('{"jsonrpc":"2.0","method":"notifications/initialized"}'))(),
    ).toBeNull();
  });

  it('describes tags with what the app wrote, through a sync (PEN-68)', async () => {
    const { nb, clone, notebook, tool, rpc } = await server();
    for (const [title, tags] of [
      ['Roadmap', ['project/penmoss']],
      ['Android', ['project/penmoss/android']],
      ['Beds', ['garden']],
    ] as const) {
      expect((await tool('create_note', { title, markdown: 'x', tags: [...tags] })).isError).toBe(
        undefined,
      );
    }
    await clone.engine.sync();
    // The Mac app describes two tags in its own clone and pushes.
    const mac = await nb.open('Mac');
    setTagDescription(mac.ops.workspace, 'project', 'Work with an end.');
    setTagDescription(mac.ops.workspace, 'project/penmoss', 'The notes app itself.');
    await mac.engine.sync();
    await clone.engine.sync();

    const all = await tool('describe_tags', {});
    expect(all.structuredContent['tags']).toEqual([
      { name: 'garden', description: null, notes: 1, ancestors: [] },
      { name: 'project', description: 'Work with an end.', notes: 2, ancestors: [] },
      {
        name: 'project/penmoss',
        description: 'The notes app itself.',
        notes: 2,
        ancestors: [{ name: 'project', description: 'Work with an end.' }],
      },
      {
        name: 'project/penmoss/android',
        description: null,
        notes: 1,
        ancestors: [
          { name: 'project', description: 'Work with an end.' },
          { name: 'project/penmoss', description: 'The notes app itself.' },
        ],
      },
    ]);
    const some = await tool('describe_tags', { tags: ['#Project/Penmoss'] });
    expect((some.structuredContent['tags'] as { name: string }[]).map((t) => t.name)).toEqual([
      'project/penmoss',
      'project/penmoss/android',
    ]);
    const bad = await tool('describe_tags', { tags: ['two words'] });
    expect(bad.isError).toBe(true);
    expect(bad.content[0]!.text).toContain('Not a valid tag: two words');
    // list_tags gives a tag's description when it has one.
    expect((await tool('list_tags', {})).structuredContent['tags']).toEqual([
      { name: 'garden', notes: 1 },
      { name: 'project/penmoss', notes: 1, description: 'The notes app itself.' },
      { name: 'project/penmoss/android', notes: 1 },
    ]);
    expect(notebook.tags().tags).toHaveLength(3);
    // The instructions tell agents the descriptions exist.
    const init = (await rpc('initialize', { protocolVersion: '2025-06-18' })).result as {
      instructions: string;
    };
    expect(init.instructions).toContain('describe_tags');
  });

  it('shows a drawing as its image link, linked to its scene, and keeps it through edits (PEN-28)', async () => {
    const { tool } = await server();
    const drawing = `[![Drawing](attachments/${'a'.repeat(64)}.svg)](attachments/${'b'.repeat(64)}.excalidraw)`;
    const markdown = `## Sketch\n\n${drawing}\n\n## Notes\n\nDraft\n`;
    const made = await tool('create_note', { title: 'Whiteboard', markdown });
    const id = made.structuredContent.id as string;
    const read = await tool('read_note', { id });
    expect(read.content[1]!.text).toBe(markdown);
    const edited = await tool('replace_text', {
      id,
      find: 'Draft',
      replace: 'Final',
      baseVersion: read.structuredContent.baseVersion,
    });
    expect(edited.isError).toBeUndefined();
    expect((await tool('read_note', { id })).content[1]!.text).toBe(
      `## Sketch\n\n${drawing}\n\n## Notes\n\nFinal\n`,
    );
  });

  it('deletes a tag and its nested tags from every note, with its description (PEN-216)', async () => {
    const { tool, saves } = await server();
    const beds = (
      await tool('create_note', {
        title: 'Beds',
        markdown: 'Raised #garden beds and #garden/herbs',
      })
    ).structuredContent.id as string;
    const seeds = (await tool('create_note', { title: 'Seeds', tags: ['garden', 'shopping'] }))
      .structuredContent.id as string;
    const before = saves();
    const deleted = await tool('delete_tag', { tag: '#garden' });
    expect(deleted.isError).toBeUndefined();
    expect(deleted.structuredContent).toMatchObject({ tag: 'garden' });
    expect((deleted.structuredContent.notes as string[]).sort()).toEqual([beds, seeds].sort());
    expect(saves()).toBe(before + 1);
    expect((await tool('read_note', { id: beds })).content[1]!.text).toContain(
      'Raised garden beds and garden/herbs',
    );
    expect((await tool('list_tags', {})).structuredContent).toEqual({
      tags: [{ name: 'shopping', notes: 1 }],
    });
    // Again: nothing to delete, nothing refused.
    expect((await tool('delete_tag', { tag: 'garden' })).structuredContent).toEqual({
      tag: 'garden',
      notes: [],
    });
    const invalid = await tool('delete_tag', { tag: 'not a tag' });
    expect(invalid.isError).toBe(true);
    expect(invalid.content[0]!.text).toContain('Not a valid tag');
  });

  it('creates, searches, reads and edits notes, and refuses what it cannot do', async () => {
    const { tool, saves } = await server();
    const made = await tool('create_note', {
      title: 'Standup',
      markdown: '## Notes\n\nShip the CLI\n',
      tags: ['work'],
    });
    expect(made.isError).toBeUndefined();
    expect(made.structuredContent).toMatchObject({ changed: true, created: true });
    const id = made.structuredContent.id as string;
    // A retried identical call returns the same note.
    expect(
      (
        await tool('create_note', {
          title: 'Standup',
          markdown: '## Notes\n\nShip the CLI\n',
          tags: ['work'],
        })
      ).structuredContent,
    ).toMatchObject({ id, created: false });
    const found = await tool('search_notes', { query: 'ship' });
    expect(found.structuredContent).toMatchObject({
      mode: 'full-text',
      results: [{ id, title: 'Standup', snippet: expect.stringContaining('**Ship**') as string }],
    });
    expect((await tool('search_notes', { query: 'ship', mode: 'semantic' })).isError).toBe(true);
    const read = await tool('read_note', { id });
    expect(read.content[1]!.text).toBe('## Notes\n\nShip the CLI\n');
    const base = read.structuredContent.baseVersion as number;
    const updated = await tool('update_section', {
      id,
      heading: 'Notes',
      markdown: 'Shipped',
      baseVersion: base,
    });
    expect(updated.structuredContent).toMatchObject({ id, changed: true });
    const conflict = await tool('replace_text', {
      id,
      find: 'Ship the CLI',
      replace: 'x',
      baseVersion: base,
    });
    expect(conflict.isError).toBe(true);
    expect(conflict.content[0]!.text).toMatch(/conflict|text_not_found/);
    const noBase = await tool('update_section', { id, heading: 'Notes', markdown: 'x' });
    expect(noBase.content[0]!.text).toMatch(
      /^Invalid arguments for update_section: baseVersion is required/,
    );
    // Nothing committed yet: no versions, and the edits made here are unversioned (G6).
    const history = await tool('get_history', { id });
    expect(history.isError).toBeUndefined();
    expect(history.structuredContent).toMatchObject({
      id,
      versions: [],
      unversioned: { authors: ['Agent'] },
    });
    // No server-only advice: what an agent reads fits a git notebook.
    const missing = await tool('read_note', { id: '0'.repeat(26) });
    expect(missing.content[0]!.text).toContain('in this git notebook');
    const comments = await tool('list_comment_threads', {});
    expect(comments.structuredContent).toEqual({ status: 'open', threads: [] });
    const daily = await tool('get_daily_note', { date: '2026-10-29' });
    expect(daily.structuredContent).toMatchObject({
      kind: 'daily',
      date: '2026-10-29',
      created: true,
    });
    const backlinks = await tool('get_backlinks', { id });
    expect(backlinks.structuredContent).toMatchObject({ id, title: 'Standup', linked: [] });
    expect(saves()).toBeGreaterThanOrEqual(4);
  });

  it('replaces markdown an agent copied from read_note, links and all, on the first call (PEN-282)', async () => {
    const { tool } = await server();
    const plan = await tool('create_note', { title: 'Plan', markdown: 'Plan text\n' });
    const made = await tool('create_note', {
      title: 'Cozomby',
      markdown: 'Its issue is opened when the build starts (see [[Plan]]).\n',
    });
    expect(plan.isError).toBeUndefined();
    const id = made.structuredContent.id as string;
    const read = await tool('read_note', { id });
    const find = 'Its issue is opened when the build starts (see [[Plan]]).';
    expect(read.content[1]!.text).toContain(find);
    const base = read.structuredContent.baseVersion as number;
    // scope "text" stays strict, and says where the text is.
    const strict = await tool('replace_text', {
      id,
      find,
      replace: 'x',
      scope: 'text',
      baseVersion: base,
    });
    expect(strict.isError).toBe(true);
    expect(strict.content[0]!.text).toContain('pass scope "markdown"');
    const replaced = await tool('replace_text', {
      id,
      find,
      replace: 'Its issue is #549 (see [[Plan]]).',
      baseVersion: base,
    });
    expect(replaced.isError).toBeUndefined();
    expect(replaced.structuredContent).toMatchObject({
      changed: true,
      summary: expect.stringContaining('in the markdown') as string,
    });
    expect((await tool('read_note', { id })).content[1]!.text).toBe(
      'Its issue is #549 (see [[Plan]]).\n',
    );
    // Prose still wins: a find that is prose is replaced in prose only.
    const prose = await tool('replace_text', {
      id,
      find: 'Its issue',
      replace: 'The issue',
      baseVersion: replaced.structuredContent.baseVersion,
    });
    expect(prose.structuredContent.summary).not.toContain('in the markdown');
  });

  it('edits one line with no read first: replace_text without a base, or a listing’s (PEN-283)', async () => {
    const { tool } = await server();
    const made = await tool('create_note', {
      title: 'Cozomby Plan',
      markdown: 'Its issue is opened when the build starts.\n\nMore plan.\n',
    });
    const id = made.structuredContent.id as string;
    // No baseVersion: find occurring once is the check.
    const noBase = await tool('replace_text', {
      id,
      find: 'opened when the build starts',
      replace: '#549',
    });
    expect(noBase.isError).toBeUndefined();
    expect(noBase.structuredContent).toMatchObject({ changed: true });
    // Twice is refused, as with a base.
    await tool('append_to_note', { id, markdown: 'More plan.' });
    const twice = await tool('replace_text', { id, find: 'More plan.', replace: 'x' });
    expect(twice.isError).toBe(true);
    expect(twice.content[0]!.text).toContain('text_ambiguous');
    // A search and list_recent give the baseVersion an edit takes.
    const found = await tool('search_notes', { query: 'issue' });
    const hit = (found.structuredContent.results as Array<Record<string, unknown>>)[0]!;
    const recent = await tool('list_recent', {});
    const listed = (recent.structuredContent.notes as Array<Record<string, unknown>>)[0]!;
    expect(listed['baseVersion']).toBe(hit['baseVersion']);
    const fromSearch = await tool('replace_text', {
      id,
      find: '#549',
      replace: '#550',
      baseVersion: hit['baseVersion'],
    });
    expect(fromSearch.isError).toBeUndefined();
    // Once the note changed, that listing's version asks for a read.
    const stale = await tool('replace_text', {
      id,
      find: '#550',
      replace: '#551',
      baseVersion: hit['baseVersion'],
    });
    expect(stale.isError).toBe(true);
    expect(stale.content[0]!.text).toMatch(/base_unknown|conflict/);
  });

  it('gives agents no AI description of text the note no longer has, but keeps one by hand (PEN-281)', async () => {
    const { tool, clone } = await server();
    const made = await tool('create_note', { title: 'Wave 9.6 Feedback', markdown: '1.' });
    const id = made.structuredContent.id as string;
    const doc = clone.ops.note(id)!;
    setAiDescription(
      doc,
      'The body is only an unfilled list, so it holds no feedback.',
      noteTextHash(doc),
    );
    const described = await tool('read_note', { id });
    expect(described.structuredContent['description']).toContain('unfilled list');
    // The list is written and the note renamed: the description no longer describes it.
    await tool('replace_text', { id, find: '1.', replace: '1. The axe is held backwards' });
    await tool('set_properties', { id, title: 'Wave 10.1 Feedback' });
    const read = await tool('read_note', { id });
    expect(read.structuredContent).not.toHaveProperty('description');
    const recent = await tool('list_recent', {});
    expect(
      (recent.structuredContent.notes as Array<Record<string, unknown>>)[0],
    ).not.toHaveProperty('description');
    const found = await tool('search_notes', { query: 'axe' });
    expect((found.structuredContent.results as Array<Record<string, unknown>>)[0]).toMatchObject({
      id,
    });
    expect(
      (found.structuredContent.results as Array<Record<string, unknown>>)[0],
    ).not.toHaveProperty('description');
    // One by hand describes the note whatever its text: agents are given it.
    setHandDescription(doc, 'Playtest notes for wave 10.');
    await tool('append_to_note', { id, markdown: '2. More.' });
    expect((await tool('read_note', { id })).structuredContent['description']).toBe(
      'Playtest notes for wave 10.',
    );
  });

  it('shows an agent a picture a note links to, and reads a text file, but nothing else (PEN-280)', async () => {
    const { tool, rpc } = await server();
    const made = await tool('create_note', {
      title: 'Wave 9.5 Feedback',
      markdown: '1. The wall cuts away.',
    });
    const id = made.structuredContent.id as string;
    const png =
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';
    const attached = await tool('attach_file', { id, name: 'wall.png', data: png });
    const path = attached.structuredContent.path as string;
    const notes = await tool('attach_file', {
      id,
      name: 'notes.txt',
      data: btoa('Door, not window.'),
    });
    const read = await tool('read_note', { id });
    expect(read.content[1]!.text).toContain(`(${path})`);
    // As read_note shows it, and with a ../ before it, as a note in a folder may.
    for (const given of [path, `../${path}`]) {
      const picture = (await rpc('tools/call', {
        name: 'read_attachment',
        arguments: { id, path: given },
      })) as {
        result: {
          content: Array<Record<string, unknown>>;
          structuredContent: Record<string, unknown>;
        };
      };
      expect(picture.result.structuredContent).toMatchObject({ path, contentType: 'image/png' });
      expect(picture.result.content[1]).toEqual({
        type: 'image',
        data: png,
        mimeType: 'image/png',
      });
    }
    const text = await tool('read_attachment', {
      id,
      path: notes.structuredContent.path,
    });
    expect(text.structuredContent).toMatchObject({ text: 'Door, not window.' });
    // Only the note's own files.
    const other = await tool('create_note', { title: 'Other', markdown: 'x' });
    const refused = await tool('read_attachment', {
      id: other.structuredContent.id,
      path,
    });
    expect(refused.isError).toBe(true);
    expect(refused.content[0]!.text).toContain('not_in_note');
    const bad = await tool('read_attachment', { id, path: '/etc/passwd' });
    expect(bad.isError).toBe(true);
  });

  it('scales a big picture down and shows a region of it at full resolution (A1784)', async () => {
    const { tool } = await server();
    const id = (await tool('create_note', { title: 'Board', markdown: 'x' })).structuredContent
      .id as string;
    const pixels = new Uint8Array(4000 * 1000 * 4).fill(200);
    const image = new PhotonImage(pixels, 4000, 1000);
    const data = toBase64(image.get_bytes());
    image.free();
    const path = (await tool('attach_file', { id, name: 'board.png', data })).structuredContent
      .path as string;
    const whole = await tool('read_attachment', { id, path });
    expect(whole.structuredContent).toMatchObject({
      width: 4000,
      height: 1000,
      shown: { width: 2576, height: 644 },
    });
    expect(String(whole.structuredContent['notice'])).toContain('pass region');
    const part = await tool('read_attachment', { id, path, region: [50, 0, 100, 50] });
    expect(part.structuredContent).toMatchObject({
      region: [50, 0, 100, 50],
      shown: { width: 2000, height: 500 },
    });
    expect(part.structuredContent['notice']).toBeUndefined();
    const wrong = await tool('read_attachment', { id, path, region: [50, 0, 10, 50] });
    expect(wrong.isError).toBe(true);
    expect(wrong.content[0]!.text).toContain('left below right');
  });

  it('names a folder tool’s own folder id and its place folderId, still taking the old words (T19)', async () => {
    const { tool } = await server();
    const made = async (name: string, args: Record<string, unknown>) => {
      const result = await tool(name, args);
      expect(result.isError, JSON.stringify(result.content)).toBeUndefined();
      return result.structuredContent;
    };
    const home = (await made('create_folder', { name: 'Home' })).id as string;
    const rooms = (await made('create_folder', { name: 'Rooms', folderId: home })).id as string;
    const garden = (await made('create_folder', { name: 'Garden', folderPath: 'Home/Rooms' }))
      .id as string;
    await made('rename_folder', { id: garden, name: 'Yard' });
    await made('move_folder', { id: garden, folderId: home, expectedFolderId: rooms });
    const moved = await tool('move_folder', {
      id: garden,
      folderId: rooms,
      expectedFolderId: rooms,
    });
    expect(moved.isError).toBe(true);
    expect(moved.content[0]!.text).toContain('folder_moved');
    // A copy answers in the words it was asked in.
    expect(await made('copy_folder', { id: rooms, folderId: null })).toMatchObject({
      folderId: null,
      notes: 0,
    });
    expect(await made('copy_folder', { folderId: rooms, parentId: null })).toMatchObject({
      parentId: null,
    });
    await made('delete_folder', { id: garden });
    await made('delete_folder', { folderId: rooms });
    const top = await made('list_folder', {});
    expect(JSON.stringify(top)).toContain('Home');
  });

  it('lists templates, makes notes from them, merges notes and picks one at random (PEN-363, PEN-373)', async () => {
    const { tool } = await server();
    const call = async (name: string, args: Record<string, unknown>) => {
      const result = await tool(name, args);
      expect(result.isError, result.content[0]?.text).toBeUndefined();
      return result.structuredContent;
    };
    // No Templates folder yet: none.
    expect(await call('list_templates', {})).toEqual({ folderId: null, templates: [] });
    const folder = (await call('create_folder', { name: 'Templates' }))['id'] as string;
    const meetings = (await call('create_folder', { name: 'Work', parentId: folder }))[
      'id'
    ] as string;
    await call('set_settings', { set: { 'template.folder': folder } });
    const meeting = (
      await call('create_note', {
        title: 'Meeting {{date}}',
        folderId: meetings,
        markdown: '# {{title}}\n\nOn {{date:dddd D MMMM}} at {{time}}.\n\n{{cursor}}',
        tags: ['meeting'],
        properties: { status: 'open' },
      })
    )['id'] as string;
    const standup = (
      await call('create_note', {
        title: 'Standup',
        folderId: folder,
        markdown: 'Topic: {{prompt:Topic|Sync}}\n\nOwner: {{prompt:Owner}}\n\nDue {{date+7d}}',
      })
    )['id'] as string;
    // Each template with the questions it asks (Templater's), their defaults too.
    expect(await call('list_templates', {})).toMatchObject({
      folderId: folder,
      templates: [
        {
          id: standup,
          title: 'Standup',
          questions: [{ label: 'Topic', default: 'Sync' }, { label: 'Owner' }],
        },
        { id: meeting, title: 'Meeting {{date}}', folder: 'Work' },
      ],
    });

    // From the template, by title: filled in the notebook's time zone, named by its title.
    const made = await call('create_note', {
      template: 'meeting {{date}}',
      markdown: 'Notes go here.',
      properties: { status: 'done' },
    });
    expect(made['templateId']).toBe(meeting);
    const note = await call('read_note', { id: made['id'] });
    expect(note).toMatchObject({ title: 'Meeting 2026-10-29', tags: ['meeting'] });
    expect(note['body']).toBe(
      '# Meeting 2026-10-29\n\nOn Thursday 29 October at 09:00.\n\nNotes go here.\n',
    );
    expect(note['properties']).toEqual({ status: 'done' });
    // Templater's placeholders, filled as the plugin does in the apps, with the agent's answers;
    // a question left out is its default, and the reply says which.
    const answered = await call('create_note', { template: 'Standup', answers: { Owner: 'Ana' } });
    expect(answered['unanswered']).toEqual(['Topic']);
    expect((await call('read_note', { id: answered['id'] }))['body']).toBe(
      'Topic: Sync\n\nOwner: Ana\n\nDue 2026-11-05\n',
    );
    const badAnswers = await tool('create_note', { template: 'Standup', answers: { Owner: 7 } });
    expect(badAnswers.isError).toBe(true);
    expect(badAnswers.content[0]!.text).toContain('answers');
    // Folder Templates (Settings → Templates): a folder's template is a setting the notebook keeps.
    await call('set_settings', { set: { [`template.for.${meetings}`]: standup } });
    expect((await call('get_settings', {}))['settings']).toMatchObject({
      [`template.for.${meetings}`]: standup,
    });
    const notAnId = await tool('set_settings', { set: { [`template.for.${meetings}`]: 'a b' } });
    expect(notAnId.isError).toBe(true);
    const missing = await tool('create_note', { template: 'Nope' });
    expect(missing.isError).toBe(true);
    expect(missing.content[0]!.text).toContain('template_not_found');

    // Merge: the text at the end, the links pointed at what it went into, and Trash.
    const kitchen = (
      await call('create_note', { title: 'Kitchen', markdown: 'Tiles.', tags: ['reno'] })
    )['id'] as string;
    const house = (await call('create_note', { title: 'House', markdown: 'Rooms.' }))[
      'id'
    ] as string;
    const plan = (await call('create_note', { title: 'Plan', markdown: 'See [[Kitchen]].' }))[
      'id'
    ] as string;
    const merged = await call('merge_notes', { id: kitchen, into: house });
    expect(merged).toMatchObject({ id: house, mergedFromId: kitchen, relinked: 1 });
    const into = await call('read_note', { id: house });
    expect(into['body']).toBe('Rooms.\n\nTiles.\n');
    expect(into['tags']).toEqual(['reno']);
    expect((await call('read_note', { id: plan }))['body']).toBe('See [[House]].\n');
    expect((await call('trash_note', { id: kitchen }))['alreadyInTrash']).toBe(true);
    const self = await tool('merge_notes', { id: house, into: house });
    expect(self.isError).toBe(true);

    // Random: from a folder, a tag, or nothing that matches.
    expect(((await call('random_note', { folderId: meetings }))['note'] as { id: string }).id).toBe(
      meeting,
    );
    expect(((await call('random_note', { tag: 'reno' }))['note'] as { id: string }).id).toBe(house);
    expect(await call('random_note', { tag: 'none' })).toEqual({ note: null });
  });

  it('duplicates and copies notes and folders, as the app does (PEN-217)', async () => {
    const { tool } = await server();
    const made = async (args: Record<string, unknown>) => {
      const result = await tool('create_note', args);
      expect(result.isError).toBeUndefined();
      return result.structuredContent.id as string;
    };
    const folder = async (args: Record<string, unknown>) =>
      (await tool('create_folder', args)).structuredContent.id as string;
    const home = await folder({ name: 'Home' });
    const rooms = await folder({ name: 'Rooms', parentId: home });
    const kitchen = await made({ title: 'Kitchen', folderId: rooms, markdown: 'Tiles.' });
    const plan = await made({ title: 'Plan', folderId: home, markdown: 'See [[Kitchen]].' });
    await tool('tag_note', { id: kitchen, add: ['reno'] });

    // Duplicate: just after it in its folder, "(copy)" then "(copy 2)", with its tags.
    const first = await tool('duplicate_note', { id: kitchen });
    expect(first.isError).toBeUndefined();
    expect(first.structuredContent).toMatchObject({ title: 'Kitchen (copy)', folderId: rooms });
    const second = await tool('duplicate_note', { id: kitchen });
    expect(second.structuredContent).toMatchObject({ title: 'Kitchen (copy 2)' });
    const copyOf = await tool('read_note', { id: first.structuredContent.id });
    expect(copyOf.structuredContent).toMatchObject({ title: 'Kitchen (copy)', tags: ['reno'] });

    // Copy a note to the top level, its tags left behind.
    const loose = await tool('copy_note', { id: kitchen, tags: false });
    expect(loose.isError).toBeUndefined();
    expect(loose.structuredContent).toMatchObject({ folderId: null, copiedFromId: kitchen });
    const looseNote = await tool('read_note', { id: loose.structuredContent.id });
    expect(looseNote.structuredContent['tags'] ?? []).toEqual([]);
    expect(looseNote.structuredContent['body']).toContain('Tiles.');

    // Copy a folder: its subfolders and notes, links pointing at the copies.
    const copied = await tool('copy_folder', { folderId: home, parentId: rooms });
    expect(copied.isError).toBeUndefined();
    expect(copied.structuredContent).toMatchObject({ parentId: rooms, notes: 4, folders: 2 });
    const listed = await tool('list_folder', { folderId: copied.structuredContent.folderId });
    const notes = listed.structuredContent['notes'] as Array<{ id: string; title: string }>;
    const planCopy = notes.find((each) => each.title === 'Plan')!;
    expect(planCopy.id).not.toBe(plan);
    const planRead = await tool('read_note', { id: planCopy.id });
    const links = planRead.structuredContent['links'] as Array<{ id: string; title: string }>;
    expect(links).toEqual([expect.objectContaining({ title: 'Kitchen' })]);
    expect(links[0]!.id).not.toBe(kitchen);
    // The original's link still points at the original Kitchen; the copy's at the copy.
    const originalLinks = await tool('get_backlinks', { id: kitchen });
    expect(JSON.stringify(originalLinks.structuredContent)).toContain(plan);
    expect(JSON.stringify(originalLinks.structuredContent)).not.toContain(planCopy.id);

    // Into itself, refused.
    const into = await tool('copy_folder', { folderId: 'nope' });
    expect(into.isError).toBe(true);
  });

  it('attach_file takes a file of 50 MB, as the app does, and refuses one byte more (A1533)', async () => {
    const { tool, rpc, clone, nb } = await server();
    const { tools } = (await rpc('tools/list')).result as {
      tools: Array<{ name: string; description: string }>;
    };
    expect(tools.find((each) => each.name === 'attach_file')!.description).toContain(
      'at most 50 MB (file_too_large)',
    );
    const id = (await tool('create_note', { title: 'Scans', markdown: 'x' })).structuredContent
      .id as string;
    // A PDF's first bytes, then zeros: the largest file Penmoss keeps.
    const file = new Uint8Array(MAX_ATTACHMENT_BYTES);
    file.set(new TextEncoder().encode('%PDF-1.7\n'));
    const kept = await tool('attach_file', {
      id,
      name: 'scan.pdf',
      data: Buffer.from(file).toString('base64'),
    });
    expect(kept.isError).toBeUndefined();
    expect(kept.structuredContent).toMatchObject({
      added: true,
      bytes: MAX_ATTACHMENT_BYTES,
      contentType: 'application/pdf',
    });
    const over = await tool('attach_file', {
      id,
      name: 'big.pdf',
      data: Buffer.concat([Buffer.from(file), Buffer.from([1])]).toString('base64'),
    });
    expect(over.isError).toBe(true);
    expect(over.content[0]!.text).toContain('file_too_large');
    expect(over.content[0]!.text).toContain('at most 50 MB');
    await clone.engine.sync();
    expect(nb.files()).toContain(kept.structuredContent['path']);
  });
});
