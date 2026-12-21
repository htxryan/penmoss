/**
 * One local MCP server over several notebooks (PEN-139, PEN-150): calls go to the notebook their
 * ids name, reads with no id cover every notebook, and a write with neither needs `notebook`.
 */
import { notebookTag, shortNoteRef } from '@penmoss/core/note-ref';
import { describe, expect, it } from 'vitest';
import {
  LocalMcpServer,
  LocalNotebook,
  NotebookBusy,
  localTools,
  withNotebookArgument,
  type NotebookSet,
  type ServedNotebook,
} from '../src/local';
import { testNotebook } from './support/notebooks';

interface ToolResult {
  isError?: boolean;
  content: { type: string; text: string }[];
  structuredContent: Record<string, unknown>;
}

const IDS: Record<string, string> = {
  Personal: '01JBNOTEBOOK00000000000P01',
  Work: '01JBNOTEBOOK00000000000W02',
  Garden: '01JBNOTEBOOK00000000000G03',
};

async function served(
  names: readonly string[],
  options: { readonly sameIds?: boolean; readonly busy?: Set<string> } = {},
) {
  const books = new Map<string, LocalNotebook>();
  for (const [index, name] of names.entries()) {
    const nb = testNotebook({
      id: IDS[name]!,
      name,
      firstId: options.sameIds ? 0 : index * 1000,
    });
    const clone = await nb.open('Agent', { create: true, kind: 'agent' });
    books.set(name, new LocalNotebook(clone.ops, nb.clock));
  }
  const used: Array<{ notebook: string; write: boolean; waitMs?: number }> = [];
  const set: NotebookSet = {
    notebooks: (): ServedNotebook[] =>
      [...books].map(([name, notebook]) => ({ name, tag: notebookTag(notebook.notebookId!) })),
    use: async (notebook, write, run, use = {}) => {
      used.push({ notebook, write, ...(use.waitMs === undefined ? {} : { waitMs: use.waitMs }) });
      if (options.busy?.has(notebook) && use.waitMs !== undefined) throw new NotebookBusy(notebook);
      return run(books.get(notebook)!);
    },
  };
  const mcp = new LocalMcpServer(set, 'Penmoss', () => {});
  let next = 1;
  const rpc = async (method: string, params: unknown) => {
    const reply = await mcp.line(JSON.stringify({ jsonrpc: '2.0', id: next++, method, params }));
    return (JSON.parse(reply!) as { result: unknown }).result;
  };
  const tool = async (name: string, args: Record<string, unknown>) =>
    (await rpc('tools/call', { name, arguments: args })) as ToolResult;
  const make = async (notebook: string, title: string, markdown = '') => {
    const made = await tool('create_note', { notebook, title, markdown });
    expect(made.isError).toBeUndefined();
    return (made.structuredContent as { id: string }).id;
  };
  const tag = (name: string) => notebookTag(IDS[name]!);
  return { books, used, rpc, tool, make, tag };
}

const text = (result: ToolResult) => result.content[0]!.text;

describe('one MCP server over several notebooks (PEN-150)', () => {
  it('lists every tool with an optional notebook, and says which notebooks it serves', async () => {
    const { rpc, tag } = await served(['Personal', 'Work']);
    const init = (await rpc('initialize', { protocolVersion: '2025-11-25' })) as {
      serverInfo: { name: string; title: string };
      instructions: string;
    };
    expect(init.serverInfo).toMatchObject({ name: 'penmoss-notebooks' });
    expect(init.instructions).toContain(`Personal (short ids ${tag('Personal')}-…)`);
    expect(init.instructions).toContain(`Work (short ids ${tag('Work')}-…)`);
    const { tools } = (await rpc('tools/list', {})) as {
      tools: Array<{
        name: string;
        description: string;
        inputSchema: { properties: Record<string, unknown>; required?: string[] };
      }>;
    };
    const expected = localTools().map((tool) => {
      const multi = withNotebookArgument(tool);
      return {
        name: multi.name,
        title: multi.title,
        description: multi.description,
        inputSchema: multi.inputSchema,
        annotations: multi.annotations,
      };
    });
    for (const tool of localTools()) {
      const listed = tools.find((each) => each.name === tool.name)!;
      expect(listed.inputSchema.properties, tool.name).toHaveProperty('notebook');
      expect(listed.inputSchema.required ?? [], tool.name).not.toContain('notebook');
      expect(Object.hasOwn(listed.inputSchema.properties, 'toNotebook'), tool.name).toBe(
        tool.transfer !== undefined,
      );
      expect(listed.description, tool.name).not.toMatch(/this git notebook/i);
    }
    // Derived from the one-notebook tool list + `withNotebookArgument` (T3 of PEN-401).
    expect(JSON.parse(JSON.stringify(tools))).toEqual(JSON.parse(JSON.stringify(expected)));
  });

  it('needs notebook for a new note when it serves several, and lists them', async () => {
    const { tool, tag } = await served(['Personal', 'Work']);
    const refused = await tool('create_note', { title: 'Where does this go?' });
    expect(refused.isError).toBe(true);
    expect(text(refused)).toContain('create_note needs notebook here');
    expect(text(refused)).toContain(`“Personal” (short ids ${tag('Personal')}-…)`);
    expect(text(refused)).toContain('“Work”');
    for (const name of [
      'get_daily_note',
      'create_folder',
      'set_settings',
      'rename_tag',
      'delete_tag',
      'rename_property',
      'delete_property',
    ]) {
      const args: Record<string, Record<string, unknown>> = {
        get_daily_note: {},
        create_folder: { name: 'Inbox' },
        set_settings: { set: { timeZone: 'UTC' } },
        rename_tag: { from: 'a', to: 'b' },
        delete_tag: { tag: 'a' },
        rename_property: { from: 'a', to: 'b' },
        delete_property: { name: 'a' },
      };
      const answer = await tool(name, args[name]!);
      expect(answer.isError, name).toBe(true);
      expect(text(answer), name).toContain(`${name} needs notebook here`);
    }
    const untagged = await tool('delete_tag', { notebook: 'Work', tag: 'a' });
    expect(untagged.structuredContent).toEqual({ notebook: 'Work', tag: 'a', notes: [] });
    const made = await tool('create_note', { notebook: 'work', title: 'Standup' });
    expect(made.isError).toBeUndefined();
    expect(made.structuredContent).toMatchObject({ notebook: 'Work', created: true });
    // By its tag too.
    const byTag = await tool('create_note', { notebook: tag('Personal'), title: 'Groceries' });
    expect(byTag.structuredContent).toMatchObject({ notebook: 'Personal' });
    const unknown = await tool('create_note', { notebook: 'Nowhere', title: 'x' });
    expect(text(unknown)).toContain('No notebook here is called “Nowhere”');
  });

  it('lists every notebook’s bases, and runs a base’s tools on its notebook (PEN-272)', async () => {
    const { tool, used } = await served(['Personal', 'Work']);
    expect(text(await tool('create_base', { title: 'Nowhere' }))).toContain(
      'create_base needs notebook here',
    );
    const made = await tool('create_base', { notebook: 'Work', title: 'Projects' });
    expect(made.structuredContent).toMatchObject({ notebook: 'Work', title: 'Projects' });
    await tool('create_base', { notebook: 'Personal', title: 'Books' });
    const listed = (await tool('list_bases', {})).structuredContent as {
      bases: { title: string; notebook: string }[];
    };
    expect(listed.bases.map((base) => [base.notebook, base.title])).toEqual([
      ['Personal', 'Books'],
      ['Work', 'Projects'],
    ]);
    const id = (made.structuredContent as { id: string }).id;
    used.length = 0;
    const changed = await tool('update_base', {
      id,
      changes: [{ op: 'addView', name: 'By Status', layout: 'kanban' }],
    });
    expect(changed.isError).toBeUndefined();
    // A full id is looked for in each notebook, then the change runs on its own.
    expect(used.filter((each) => each.write)).toEqual([{ notebook: 'Work', write: true }]);
    const query = await tool('query_base', { id, view: 'By Status' });
    expect(query.structuredContent).toMatchObject({ notebook: 'Work', total: 0 });
  });

  it('serving one notebook, needs no notebook argument', async () => {
    const { tool } = await served(['Personal']);
    const made = await tool('create_note', { title: 'Only one' });
    expect(made.isError).toBeUndefined();
    expect(made.structuredContent).toMatchObject({ notebook: 'Personal' });
    expect((await tool('get_daily_note', {})).isError).toBeUndefined();
  });

  it('finds a note’s notebook by its short id or its full id', async () => {
    const { tool, make, used } = await served(['Personal', 'Work']);
    const groceries = await make('Personal', 'Groceries', 'Eggs.');
    const standup = await make('Work', 'Standup', 'Ship it.');
    const short = shortNoteRef(IDS['Work']!, standup);
    const read = await tool('read_note', { id: short });
    expect(read.isError).toBeUndefined();
    expect(read.structuredContent).toMatchObject({
      notebook: 'Work',
      id: standup,
      title: 'Standup',
    });
    // The metadata line says so too.
    expect(JSON.parse(text(read))).toMatchObject({ notebook: 'Work', id: standup });
    used.length = 0;
    const full = await tool('append_to_note', { id: groceries, markdown: 'Milk.' });
    expect(full.structuredContent).toMatchObject({ notebook: 'Personal', changed: true });
    expect(used.filter((each) => each.write).map((each) => each.notebook)).toEqual(['Personal']);
    // A notebook that contradicts the id.
    const wrong = await tool('read_note', { id: short, notebook: 'Personal' });
    expect(wrong.isError).toBe(true);
    expect(text(wrong)).toContain(`is in the notebook “Work”, not “Personal”`);
    // One that agrees is fine.
    expect((await tool('read_note', { id: short, notebook: 'Work' })).isError).toBeUndefined();
    // A short id of a notebook not served, and an id no notebook holds.
    const stranger = await tool('read_note', {
      id: `${notebookTag('elsewhere')}-${standup.slice(-8)}`,
    });
    expect(text(stranger)).toContain('a notebook this server does not serve');
    const missing = await tool('read_note', { id: '01JBZZZZZZZZZZZZZZZZZZZZZZ' });
    expect(text(missing)).toContain('in any notebook here');
  });

  it('asks which notebook when a full id is in more than one', async () => {
    const { tool, make } = await served(['Personal', 'Work'], { sameIds: true });
    const a = await make('Personal', 'Twin A');
    const b = await make('Work', 'Twin B');
    expect(a).toBe(b);
    const both = await tool('read_note', { id: a });
    expect(text(both)).toContain('is in more than one notebook (“Personal”, “Work”)');
    const one = await tool('read_note', { id: a, notebook: 'Work' });
    expect(one.structuredContent).toMatchObject({ notebook: 'Work', title: 'Twin B' });
  });

  it('searches every notebook, naming each result’s notebook; notebook narrows it', async () => {
    const { tool, make } = await served(['Personal', 'Work', 'Garden']);
    await make('Personal', 'Tomato soup', 'Tomatoes, basil.');
    await make('Work', 'Tomato project', 'Plan the tomato launch.');
    await make('Garden', 'Tomatoes', 'Plant tomatoes in May.');
    await make('Garden', 'Roses', 'Prune in March.');
    const found = await tool('search_notes', { query: 'tomato*' });
    expect(found.isError).toBeUndefined();
    const results = found.structuredContent['results'] as Array<{
      notebook: string;
      title: string;
    }>;
    expect(new Set(results.map((hit) => hit.notebook))).toEqual(
      new Set(['Personal', 'Work', 'Garden']),
    );
    // Each notebook's best first, in turn.
    expect(results.slice(0, 3).map((hit) => hit.notebook)).toEqual(['Personal', 'Work', 'Garden']);
    const narrowed = await tool('search_notes', { query: 'tomato*', notebook: 'Garden' });
    expect(narrowed.structuredContent).toMatchObject({ notebook: 'Garden' });
    expect(
      (narrowed.structuredContent['results'] as unknown[]).every(
        (hit) => !(hit as Record<string, unknown>)['notebook'],
      ),
    ).toBe(true);
    const limited = await tool('search_notes', { query: 'tomato*', limit: 2 });
    expect(limited.structuredContent['results']).toHaveLength(2);
  });

  it('lists recent notes, tags, settings and threads across notebooks', async () => {
    const { tool, make } = await served(['Personal', 'Work']);
    await make('Personal', 'Old');
    await make('Work', 'Newer');
    const recent = await tool('list_recent', {});
    const notes = recent.structuredContent['notes'] as Array<{ notebook: string; title: string }>;
    expect(notes.map((note) => `${note.notebook}/${note.title}`).sort()).toEqual([
      'Personal/Old',
      'Work/Newer',
    ]);
    await tool('tag_note', { id: (notes[0] as unknown as { id: string }).id, add: ['shared'] });
    await tool('tag_note', { id: (notes[1] as unknown as { id: string }).id, add: ['shared'] });
    const tags = await tool('list_tags', {});
    expect(tags.structuredContent['tags']).toEqual([
      { name: 'shared', notes: 2, notebooks: ['Personal', 'Work'] },
    ]);
    const settings = await tool('get_settings', {});
    expect(
      (settings.structuredContent['notebooks'] as Array<{ notebook: string }>).map(
        (each) => each.notebook,
      ),
    ).toEqual(['Personal', 'Work']);
    const threads = await tool('list_comment_threads', {});
    expect(threads.isError).toBeUndefined();
    expect(threads.structuredContent).toMatchObject({ threads: [] });
  });

  it('lists the top of every notebook, and a folder by its id or path', async () => {
    const { tool } = await served(['Personal', 'Work']);
    const journal = await tool('create_folder', { notebook: 'Personal', name: 'Journal' });
    const folderId = (journal.structuredContent as { id: string }).id;
    await tool('create_folder', { notebook: 'Work', name: 'Projects' });
    const top = await tool('list_folder', {});
    expect(top.structuredContent['notebooks']).toEqual([
      expect.objectContaining({ name: 'Personal' }),
      expect.objectContaining({ name: 'Work' }),
    ]);
    const folders = top.structuredContent['folders'] as Array<{ notebook: string; name: string }>;
    expect(folders.map((folder) => `${folder.notebook}/${folder.name}`)).toEqual([
      'Personal/Journal',
      'Work/Projects',
    ]);
    const byId = await tool('list_folder', { folderId });
    expect(byId.structuredContent).toMatchObject({ notebook: 'Personal' });
    const byPath = await tool('list_folder', { path: 'Projects' });
    expect(byPath.structuredContent).toMatchObject({ notebook: 'Work' });
    // A note made in a folder goes to the folder's notebook, with no notebook argument.
    const inFolder = await tool('create_note', { title: 'Today', folderId });
    expect(inFolder.structuredContent).toMatchObject({ notebook: 'Personal' });
  });

  it('moves a note into another notebook as a new note, with its files and tags, the original to Trash (PEN-217)', async () => {
    const { tool, make, books, tag } = await served(['Personal', 'Work']);
    const note = await make('Personal', 'Recipe', 'Bake it.');
    await tool('tag_note', { id: note, add: ['kitchen'] });
    const png = Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex').toString('base64');
    const attached = await tool('attach_file', { id: note, name: 'cake.png', data: png });
    expect(attached.isError).toBeUndefined();
    const path = (attached.structuredContent as { path: string }).path;
    const work = await tool('create_folder', { notebook: 'Work', name: 'Archive' });
    const workFolder = (work.structuredContent as { id: string }).id;
    // The folder names the notebook: no toNotebook needed.
    const moved = await tool('move_note', { id: note, folderId: workFolder });
    expect(moved.isError).toBeUndefined();
    const copy = moved.structuredContent;
    expect(copy).toMatchObject({
      notebook: 'Work',
      folderId: workFolder,
      movedFrom: 'Personal',
      movedFromId: note,
    });
    expect(copy['id']).not.toBe(note);
    expect(copy['shortId']).toMatch(new RegExp(`^${tag('Work')}-`));
    const read = await tool('read_note', { id: copy['id'] });
    expect(read.structuredContent).toMatchObject({ notebook: 'Work', title: 'Recipe' });
    expect(read.structuredContent['body']).toContain('Bake it.');
    expect(read.structuredContent['tags']).toEqual(['kitchen']);
    expect(await books.get('Work')!.attachmentAt(path)).not.toBeNull();
    // The original is in Trash in Personal, where it can be restored.
    const original = await tool('read_note', { id: note });
    expect(original.structuredContent).toMatchObject({ notebook: 'Personal', deleted: true });
  });

  it('copies a note or a folder into another notebook by toNotebook, links pointing at the copies (PEN-217)', async () => {
    const { tool, make } = await served(['Personal', 'Work']);
    const home = await tool('create_folder', { notebook: 'Personal', name: 'Home' });
    const homeId = (home.structuredContent as { id: string }).id;
    const inner = await tool('create_folder', {
      notebook: 'Personal',
      name: 'Rooms',
      parentId: homeId,
    });
    const innerId = (inner.structuredContent as { id: string }).id;
    const plan = await tool('create_note', {
      title: 'Plan',
      folderId: homeId,
      markdown: 'See [[Kitchen]].',
    });
    const planId = (plan.structuredContent as { id: string }).id;
    const kitchen = await tool('create_note', {
      title: 'Kitchen',
      folderId: innerId,
      markdown: 'Tiles.',
    });
    const kitchenId = (kitchen.structuredContent as { id: string }).id;
    await tool('tag_note', { id: kitchenId, add: ['reno'] });

    const copied = await tool('copy_folder', { folderId: homeId, toNotebook: 'Work', tags: false });
    expect(copied.isError).toBeUndefined();
    expect(copied.structuredContent).toMatchObject({
      notebook: 'Work',
      parentId: null,
      notes: 2,
      folders: 2,
      copiedFrom: 'Personal',
    });
    const folderId = copied.structuredContent['folderId'] as string;
    const listed = await tool('list_folder', { folderId });
    expect(listed.structuredContent).toMatchObject({ notebook: 'Work' });
    expect(JSON.stringify(listed.structuredContent)).toContain('Rooms');
    // The originals stay, untouched.
    expect((await tool('read_note', { id: planId })).structuredContent).not.toHaveProperty(
      'trashed',
      true,
    );
    const found = await tool('search_notes', { query: 'Kitchen', notebook: 'Work' });
    const copyOfKitchen = (
      found.structuredContent['results'] as Array<{ id: string; title: string }>
    ).find((each) => each.title === 'Kitchen')!;
    expect(copyOfKitchen.id).not.toBe(kitchenId);
    const kitchenCopy = await tool('read_note', { id: copyOfKitchen.id });
    // tags: false leaves the tags behind.
    expect(kitchenCopy.structuredContent['tags'] ?? []).toEqual([]);

    const single = await make('Personal', 'Groceries', 'Eggs.');
    const one = await tool('copy_note', { id: single, toNotebook: 'Work' });
    expect(one.structuredContent).toMatchObject({
      notebook: 'Work',
      folderId: null,
      copiedFrom: 'Personal',
      copiedFromId: single,
    });
    expect((await tool('read_note', { id: single })).structuredContent).toMatchObject({
      notebook: 'Personal',
    });
  });

  it('moves a folder into another notebook, and refuses what cannot cross (PEN-217)', async () => {
    const { tool, make } = await served(['Personal', 'Work']);
    const home = await tool('create_folder', { notebook: 'Personal', name: 'Home' });
    const homeId = (home.structuredContent as { id: string }).id;
    const note = await tool('create_note', {
      title: 'Boiler',
      folderId: homeId,
      markdown: 'Service.',
    });
    const noteId = (note.structuredContent as { id: string }).id;
    const work = await tool('create_folder', { notebook: 'Work', name: 'Archive' });
    const workFolder = (work.structuredContent as { id: string }).id;

    // before/after only reorder among siblings in one notebook.
    const reordered = await tool('move_folder', {
      folderId: homeId,
      parentId: workFolder,
      after: workFolder,
    });
    expect(reordered.isError).toBe(true);
    // A folder that toNotebook does not hold.
    const personalFolder = await tool('create_folder', { notebook: 'Personal', name: 'Other' });
    const otherId = (personalFolder.structuredContent as { id: string }).id;
    const wrong = await tool('copy_note', { id: noteId, toNotebook: 'Work', folderId: otherId });
    expect(wrong.isError).toBe(true);
    expect(text(wrong)).toContain(`No folder ${otherId} in “Work”`);
    const nowhere = await tool('copy_note', { id: noteId, toNotebook: 'Nowhere' });
    expect(text(nowhere)).toContain('No notebook here is called “Nowhere”');

    const moved = await tool('move_folder', { folderId: homeId, parentId: workFolder });
    expect(moved.isError).toBeUndefined();
    expect(moved.structuredContent).toMatchObject({
      notebook: 'Work',
      parentId: workFolder,
      notes: 1,
      folders: 1,
      movedFrom: 'Personal',
    });
    expect((await tool('read_note', { id: noteId })).structuredContent).toMatchObject({
      deleted: true,
    });
    const top = await tool('list_folder', { notebook: 'Personal' });
    expect(JSON.stringify(top.structuredContent)).not.toContain('"Home"');

    // Within its own notebook a move stays a move: the same note, the same id.
    const recipe = await make('Personal', 'Recipe');
    const kitchen = await tool('create_folder', { notebook: 'Personal', name: 'Kitchen' });
    const kitchenId = (kitchen.structuredContent as { id: string }).id;
    const local = await tool('move_note', { id: recipe, folderId: kitchenId });
    expect(local.isError).toBeUndefined();
    expect(local.structuredContent).toMatchObject({ notebook: 'Personal' });
    const duplicated = await tool('duplicate_note', { id: recipe });
    expect(duplicated.structuredContent).toMatchObject({
      notebook: 'Personal',
      title: 'Recipe (copy)',
      folderId: kitchenId,
    });
  });

  it('leaves out a notebook that stays busy, and says so', async () => {
    const { tool, make } = await served(['Personal', 'Work'], { busy: new Set(['Work']) });
    await make('Personal', 'Tomato soup', 'Tomatoes.');
    const found = await tool('search_notes', { query: 'tomato*' });
    expect(found.isError).toBeUndefined();
    expect(found.structuredContent['skipped']).toEqual([
      { notebook: 'Work', reason: 'busy syncing' },
    ]);
    expect(found.structuredContent['results']).toHaveLength(1);
  });
});
