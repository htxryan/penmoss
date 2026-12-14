/**
 * Bases in a git notebook (PEN-27, B3): a base renders as `Name.base`, moves, renames, goes to
 * Trash and comes back like a note, and an older client renders nothing rather than a note.
 */
import { emptyBase } from '@penmoss/core/bases';
import { readBase, setView } from '@penmoss/model/base';
import { readTitle, setTitle } from '@penmoss/model/note';
import { setProperty } from '@penmoss/model/properties';
import { describe, expect, it } from 'vitest';
import { RENDER_VERSION } from '../src';
import { LocalNotebook } from '../src/local';
import { testNotebook } from './support/notebooks';

const decoder = new TextDecoder();

describe('a base in a git notebook (B3)', () => {
  it('renders as Name.base beside the notes, owned by where it was put, not frontmatter', async () => {
    const nb = testNotebook();
    const a = await nb.open('A', { create: true });
    const reading = a.ops.createFolder({ name: 'Reading', parentId: null });
    a.ops.createNote({ title: 'Dune', markdown: 'spice', folderId: reading });
    const id = a.ops.createNote({
      title: 'Reading',
      kind: 'base',
      folderId: reading,
      base: {
        ...emptyBase('v1', { and: ['file.inFolder("Reading")'] }),
        formulas: { recommend: 'if(rating >= 4, "Recommend", "")' },
      },
    });
    await a.engine.sync();
    const files = nb.rendered();
    expect([...files.keys()].sort()).toEqual(['Reading/Dune.md', 'Reading/Reading.base']);
    expect(files.get('Reading/Reading.base')).toBe(`filters:
  and:
    - file.inFolder("Reading")
formulas:
  recommend: if(rating >= 4, "Recommend", "")
views:
  - type: table
    name: Table
    order:
      - file.name
`);
    // A second device reads the same base, and renders it byte for byte.
    const b = await nb.open('B');
    await b.engine.sync();
    expect(readBase(b.engine.replica.note(id)!).formulas).toEqual({
      recommend: 'if(rating >= 4, "Recommend", "")',
    });
    expect((await b.engine.renderAll(nb.head()!)).wanted).toEqual(
      (await a.engine.renderAll(nb.head()!)).wanted,
    );
  });

  it('a view changed, a rename and a move rewrite its file; Trash removes it, restore brings it back', async () => {
    const nb = testNotebook();
    const a = await nb.open('A', { create: true });
    const id = a.ops.createNote({ title: 'Projects', kind: 'base', base: emptyBase('v1') });
    await a.engine.sync();
    expect(nb.rendered().has('Projects.base')).toBe(true);

    setView(a.engine.replica.note(id)!, { id: 'v1', type: 'kanban', name: 'Board' });
    await a.engine.sync();
    expect(nb.rendered().get('Projects.base')).toContain('type: kanban\n    name: Board');

    setTitle(a.engine.replica.note(id)!, 'Work');
    const archive = a.ops.createFolder({ name: 'Archive', parentId: null });
    a.ops.move(id, archive);
    await a.engine.sync();
    expect([...nb.rendered().keys()]).toEqual(['Archive/Work.base']);

    a.ops.trash(id);
    await a.engine.sync();
    expect([...nb.rendered().keys()]).toEqual([]);
    a.ops.restore(id);
    await a.engine.sync();
    expect([...nb.rendered().keys()]).toEqual(['Archive/Work.base']);
    expect(readTitle(a.engine.replica.note(id)!)).toBe('Work');
  });

  it('a .base file someone else wrote is theirs: a base never takes its name or rewrites it', async () => {
    const nb = testNotebook();
    const a = await nb.open('A', { create: true });
    await a.engine.sync();
    await nb.remote.commitAs(nb.branch, { 'Reading.base': 'views: []\n' });
    a.ops.createNote({ title: 'Reading', kind: 'base' });
    await a.engine.sync();
    const files = nb.rendered();
    expect(files.get('Reading.base')).toBe('views: []\n');
    const mine = [...files.keys()].filter((path) => path !== 'Reading.base');
    expect(mine).toEqual([expect.stringMatching(/^Reading \(\w+\)\.base$/)]);
  });

  it('a base deleted for good takes its file, so its folder keeps its name (#346)', async () => {
    const nb = testNotebook();
    const a = await nb.open('A', { create: true });
    const folder = a.ops.createFolder({ name: 'Projects', parentId: null });
    a.ops.createNote({ title: 'Plan', markdown: 'x', folderId: folder });
    const base = a.ops.createNote({ title: 'Untitled', kind: 'base', folderId: folder });
    await a.engine.sync();
    expect([...nb.rendered().keys()].sort()).toEqual([
      'Projects/Plan.md',
      'Projects/Untitled.base',
    ]);
    a.ops.purge(base);
    await a.engine.sync();
    a.ops.createNote({ title: 'Later', markdown: 'y', folderId: folder });
    await a.engine.sync();
    // Left behind, the file was a stranger's, holding "Projects": the folder moved to a suffix.
    expect([...nb.rendered().keys()].sort()).toEqual(['Projects/Later.md', 'Projects/Plan.md']);
  });

  it('filters by the folder Penmoss shows, though its directory on disk has a suffix (#346)', async () => {
    const nb = testNotebook();
    const a = await nb.open('A', { create: true });
    await a.engine.sync();
    // A file Penmoss didn't write holds "Projects", so Penmoss's folder gets a suffix on disk.
    await nb.remote.commitAs(nb.branch, { 'Projects/notes.txt': 'mine\n' });
    const notebook = new LocalNotebook(a.ops, nb.clock);
    const projects = a.ops.createFolder({ name: 'Projects', parentId: null });
    const plan = a.ops.createFolder({ name: 'Plan', parentId: projects });
    const note = a.ops.createNote({ title: 'Roadmap', markdown: 'x', folderId: plan });
    const id = a.ops.createNote({
      title: 'Plan',
      kind: 'base',
      folderId: plan,
      base: emptyBase('v1', { and: ['file.inFolder("Projects/Plan")'] }),
    });
    await a.engine.sync();
    expect([...nb.rendered().keys()]).toEqual(
      expect.arrayContaining([expect.stringMatching(/^Projects \(\w+\)\/Plan\/Roadmap\.md$/)]),
    );
    const rows = notebook.queryBase({ id }).rows;
    expect(rows.map((row) => row.id)).toEqual([note]);
  });

  it('a client from before bases renders nothing once a newer one has written the notebook', async () => {
    expect(RENDER_VERSION).toBeGreaterThanOrEqual(6);
    const nb = testNotebook();
    const a = await nb.open('A', { create: true });
    a.ops.createNote({ title: 'Reading', kind: 'base' });
    await a.engine.sync();
    const info = JSON.parse(
      decoder.decode(nb.remote.read(nb.head()!, '.penmoss/notebook.json')!),
    ) as Record<string, unknown>;
    expect(info['renderVersion']).toBe(RENDER_VERSION);
  });
});

describe('New Base (PEN-27, B2)', () => {
  it('makes a base with one Table, filtered to its folder, or over every note at the top level', async () => {
    const nb = testNotebook();
    const clone = await nb.open('Phone', { create: true });
    const notebook = new LocalNotebook(clone.ops, nb.clock);
    const books = clone.ops.createFolder({ name: 'Books', parentId: null });
    const sf = clone.ops.createFolder({ name: 'Sci-fi', parentId: books });
    const inFolder = notebook.createBase({ folderId: sf });
    const top = notebook.createBase({ folderId: null });
    const doc = clone.engine.replica.note(inFolder)!;
    expect(readBase(doc).filters).toEqual({ and: ['file.inFolder("Books/Sci-fi")'] });
    expect(readBase(doc).views.map((view) => [view.type, view.name])).toEqual([['table', 'Table']]);
    expect(readBase(clone.engine.replica.note(top)!).filters).toBeUndefined();
    expect(notebook.listFolder({ folderId: sf }).notes).toEqual([
      expect.objectContaining({ id: inFolder, kind: 'base' }),
    ]);
    expect(() => notebook.createBase({ folderId: 'nowhere' })).toThrow(
      expect.objectContaining({ status: 422, code: 'folder_not_found' }) as unknown,
    );
  });
});

describe('the note tools leave bases out, or name them (PEN-27)', () => {
  it('search, list_recent and tags skip a base; list_folder names it; read and edit refuse it', async () => {
    const nb = testNotebook();
    const clone = await nb.open('Agent', { create: true, kind: 'agent' });
    const notebook = new LocalNotebook(clone.ops, nb.clock);
    notebook.create({ title: 'Reading list', markdown: 'books', tags: ['books'], folderId: null });
    const base = clone.ops.createNote({ title: 'Reading', kind: 'base' });

    expect(notebook.listNotes({}).notes.map((each) => each.title)).toEqual(['Reading list']);
    expect(notebook.listNotes({ title: 'Reading' }).notes).toEqual([]);
    const found = await notebook.search({
      q: 'reading',
      mode: 'full-text',
      limit: 10,
      tag: null,
      folderId: null,
      after: null,
      before: null,
    });
    expect(found.results.map((each) => each.title)).toEqual(['Reading list']);
    expect(notebook.listFolder({}).notes).toEqual([
      expect.objectContaining({ title: 'Reading list' }),
      expect.objectContaining({ id: base, title: 'Reading', kind: 'base' }),
    ]);

    for (const run of [
      () => notebook.content(base),
      () => notebook.view(base, {}),
      () => notebook.edit(base, { op: 'append', markdown: 'x' }, null),
    ]) {
      expect(() => run()).toThrow(
        expect.objectContaining({ status: 422, code: 'is_base' }) as unknown,
      );
    }
  });
});

describe('a base’s rows (PEN-268)', () => {
  it('runs a view over the notebook’s notes: filters, formulas, sorts, groups, summaries, paged', async () => {
    const nb = testNotebook();
    const clone = await nb.open('Mac', { create: true });
    const notebook = new LocalNotebook(clone.ops, nb.clock);
    const reading = clone.ops.createFolder({ name: 'Reading', parentId: null });
    const people = clone.ops.createFolder({ name: 'People', parentId: null });
    const herbertId = clone.ops.createNote({
      title: 'Frank Herbert',
      markdown: 'author',
      folderId: people,
    });
    const book = (title: string, status: string, rating: number, body = '') => {
      const note = clone.ops.createNote({ title, markdown: body, folderId: reading });
      const doc = clone.engine.replica.note(note)!;
      setProperty(doc, 'status', status);
      setProperty(doc, 'rating', rating);
      return note;
    };
    const dune = book('Dune', 'Reading', 5, 'By [[Frank Herbert]]');
    book('Piranesi', 'Finished', 4);
    book('Overstory', 'Finished', 3);
    const id = notebook.createBase({ folderId: reading, title: 'Books' });
    const doc = clone.engine.replica.note(id)!;
    setView(doc, {
      ...readBase(doc).views[0]!,
      name: 'All Books',
      order: ['file.name', 'rating', 'formula.stars', 'file.links'],
      sort: [{ property: 'rating', direction: 'DESC' }],
      groupBy: { property: 'status', direction: 'ASC' },
      summaries: { rating: 'Average' },
    });
    await clone.engine.sync();

    const result = notebook.queryBase({ id, view: 'all books', limit: 2 });
    expect(result.base).toEqual({ id, title: 'Books' });
    expect(result.view.name).toBe('All Books');
    expect(result.total).toBe(3);
    expect(result.rows.map((row) => row.path)).toEqual(['Reading/Dune.md', 'Reading/Piranesi.md']);
    expect(result.rows[0]!.values['file.links']).toEqual(['[[Frank Herbert]]']);
    expect(result.next).toBe(2);
    expect(result.groups!.map((g) => [g.label, g.count])).toEqual([
      ['Finished', 2],
      ['Reading', 1],
    ]);
    expect(result.summaries['rating']).toEqual({ name: 'Average', value: 4 });
    expect(result.problems).toEqual([
      expect.objectContaining({
        where: 'formula',
        name: 'stars',
        message: "There's no formula called “stars”.",
      }),
    ]);
    // `this` is the base, or the note it is seen beside.
    setView(doc, { ...readBase(doc).views[0]!, filters: 'file.hasLink(this)' });
    expect(notebook.queryBase({ id, thisId: herbertId }).rows.map((row) => row.id)).toEqual([dune]);
    expect(notebook.queryBase({ id }).total).toBe(0);

    expect(() => notebook.queryBase({ id, view: 'Nope' })).toThrow(
      expect.objectContaining({ status: 404, code: 'view_not_found' }) as unknown,
    );
    expect(() => notebook.queryBase({ id: dune })).toThrow(
      expect.objectContaining({ status: 422, code: 'not_a_base' }) as unknown,
    );
  });
});
