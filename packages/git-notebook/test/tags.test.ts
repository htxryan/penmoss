/**
 * Managing tags in a git notebook (the Tags page, finding 8 of Ryan's review of #192): renaming
 * into a tag that exists (a merge), and deleting a tag from every note, Trash included.
 */
import { describe, expect, it } from 'vitest';
import { noteTags } from '@penmoss/model/tags';
import { setTagDescription } from '@penmoss/model/workspace';
import { LocalNotebook, propertiesOp } from '../src/local';
import { testNotebook } from './support/notebooks';

async function setup() {
  const nb = testNotebook();
  const clone = await nb.open('Agent', { create: true, kind: 'agent' });
  const notebook = new LocalNotebook(clone.ops, nb.clock);
  const create = (title: string, markdown: string, tags: string[] = []) =>
    notebook.create({ title, markdown, tags, folderId: null }).reply.id;
  return { notebook, create };
}

describe('a tag’s AI description reads the notes (A1677)', () => {
  it('gives every live note, newest first, with its title, tags, description and text', async () => {
    const nb = testNotebook();
    const clone = await nb.open('Agent', { create: true, kind: 'agent' });
    const notebook = new LocalNotebook(clone.ops, nb.clock);
    const beds = notebook.create({
      title: 'Beds',
      markdown: 'Raised #garden beds',
      tags: [],
      folderId: null,
    }).reply.id;
    nb.tick();
    const seeds = notebook.create({
      title: 'Seeds',
      markdown: 'Order seeds',
      tags: ['garden', 'shopping'],
      folderId: null,
    }).reply.id;
    notebook.edit(seeds, propertiesOp({ description: 'What to sow in spring.' }), null);
    nb.tick();
    const old = notebook.create({
      title: 'Old',
      markdown: 'An old #garden plan',
      tags: [],
      folderId: null,
    }).reply.id;
    notebook.trash(old);

    const notes = notebook.tagPromptNotes();
    expect(notes.map((note) => note.title)).toEqual(['Seeds', 'Beds']);
    expect(notes[0]).toMatchObject({
      tags: ['garden', 'shopping'],
      description: 'What to sow in spring.',
    });
    expect(notes[1]).toMatchObject({ tags: ['garden'], description: null });
    expect(notes[1]!.text).toContain('Raised #garden beds');
    expect(beds).not.toBe(seeds);
  });
});

describe('tags in a git notebook', () => {
  it('refuses to rename into a tag that exists unless asked to merge, then merges', async () => {
    const { notebook, create } = await setup();
    const cf = create('Workers', 'Deploy with #cf today');
    const both = create('R2', 'Buckets #cf and #cloudflare');
    const cloud = create('D1', 'Tables', ['cloudflare']);
    expect(() => notebook.renameTag({ from: 'cf', to: 'cloudflare' })).toThrow(/exists already/);

    const merged = notebook.renameTag({ from: 'cf', to: 'cloudflare', merge: true });
    expect(merged.notes.sort()).toEqual([cf, both].sort());
    expect(notebook.content(cf).tags).toEqual(['cloudflare']);
    expect(notebook.content(cf).body).toContain('Deploy with #cloudflare today');
    expect(notebook.content(both).tags).toEqual(['cloudflare']);
    expect(notebook.content(cloud).tags).toEqual(['cloudflare']);
    expect(notebook.tags().tags).toEqual([{ name: 'cloudflare', notes: 3 }]);
  });

  it('deletes a tag and those nested under it from every note, Trash too; the notes stay', async () => {
    const { notebook, create } = await setup();
    const inline = create('Beds', 'Raised #garden beds and #garden/herbs, with #tools');
    const front = create('Seeds', 'Order seeds', ['garden', 'shopping']);
    const trashed = create('Old', 'An old #garden plan');
    const other = create('Shed', 'Fix the #gardening shed');
    notebook.trash(trashed);

    const deleted = notebook.deleteTag({ tag: '#Garden' });
    expect(deleted.tag).toBe('garden');
    expect(deleted.notes.sort()).toEqual([inline, front, trashed].sort());
    expect(notebook.content(inline).tags).toEqual(['tools']);
    // The word stays in the sentence, without its `#`.
    expect(notebook.content(inline).body).toContain(
      'Raised garden beds and garden/herbs, with #tools',
    );
    expect(notebook.content(front).tags).toEqual(['shopping']);
    expect(notebook.content(trashed).tags).toEqual([]);
    expect(notebook.content(trashed).deleted).toBe(true);
    expect(notebook.content(other).tags).toEqual(['gardening']);
    expect(notebook.tags().tags.map((tag) => tag.name)).toEqual(['gardening', 'shopping', 'tools']);

    // Nothing left to delete: no note changes.
    expect(notebook.deleteTag({ tag: 'garden' }).notes).toEqual([]);
    expect(() => notebook.deleteTag({ tag: 'not a tag' })).toThrow(/valid tag/);
  });

  it('renames and deletes a tag on a base too, as the Mac does', async () => {
    const { notebook } = await setup();
    const base = notebook.ops.createNote({ title: 'Reading', kind: 'base' });
    expect(notebook.tagNotes([base], 'books', true).notes).toEqual([base]);
    const tags = () => noteTags(notebook.ops.note(base)!);
    expect(notebook.renameTag({ from: 'books', to: 'library' }).notes).toEqual([base]);
    expect(tags()).toEqual(['library']);
    expect(notebook.changeTags([{ from: 'library', to: 'shelf' }]).notes).toEqual([base]);
    expect(notebook.deleteTag({ tag: 'shelf' }).notes).toEqual([base]);
    expect(tags()).toEqual([]);
  });

  it('takes a deleted tag’s description, and its nested tags’, with it (PEN-216)', async () => {
    const { notebook, create } = await setup();
    create('Beds', 'Raised #garden beds and #garden/herbs, with #tools');
    const workspace = notebook.ops.workspace;
    setTagDescription(workspace, 'garden', 'The allotment.');
    setTagDescription(workspace, 'garden/herbs', 'What grows by the door.');
    setTagDescription(workspace, 'tools', 'What is in the shed.');

    notebook.deleteTag({ tag: 'garden' });
    expect(notebook.describeTags().tags.map((tag) => [tag.name, tag.description ?? null])).toEqual([
      ['tools', 'What is in the shed.'],
    ]);
  });

  it('moves a renamed tag’s description with it, keeping the new name’s own (PEN-216)', async () => {
    const { notebook, create } = await setup();
    create('Beds', 'Raised #garden beds and #yard');
    const workspace = notebook.ops.workspace;
    setTagDescription(workspace, 'garden', 'The allotment.');
    notebook.renameTag({ from: 'garden', to: 'plot' });
    expect(notebook.tags().tags).toContainEqual({
      name: 'plot',
      notes: 1,
      description: 'The allotment.',
    });

    setTagDescription(workspace, 'yard', 'Behind the house.');
    notebook.renameTag({ from: 'plot', to: 'yard', merge: true });
    expect(notebook.tags().tags).toEqual([
      { name: 'yard', notes: 1, description: 'Behind the house.' },
    ]);
  });

  it('changes tags for the app with an Undo that puts back the notes and descriptions (PEN-216)', async () => {
    const { notebook, create } = await setup();
    const beds = create('Beds', 'Raised #garden beds and #garden/herbs', ['tools']);
    const seeds = create('Seeds', 'Order seeds', ['garden']);
    const workspace = notebook.ops.workspace;
    setTagDescription(workspace, 'garden', 'The allotment.');

    const deleted = notebook.changeTags([{ from: 'garden', to: null }]);
    expect(deleted.notes.sort()).toEqual([beds, seeds].sort());
    expect(deleted.descriptions).toEqual({ garden: '' });
    expect(notebook.content(beds).body).toContain('Raised garden beds and garden/herbs');
    expect(notebook.tags().tags.map((tag) => tag.name)).toEqual(['tools']);

    const undone = notebook.undoTagChange(deleted.undo);
    expect(undone.notes.sort()).toEqual([beds, seeds].sort());
    expect(undone.descriptions).toEqual({ garden: 'The allotment.' });
    expect(notebook.content(beds).body).toContain('Raised #garden beds and #garden/herbs');
    expect(notebook.tags().tags).toContainEqual({
      name: 'garden',
      notes: 2,
      description: 'The allotment.',
    });
    // Once only.
    expect(() => notebook.undoTagChange(deleted.undo)).toThrow(/no longer be undone/);

    const merged = notebook.changeTags([{ from: 'garden', to: 'tools' }]);
    expect(merged.notes.sort()).toEqual([beds, seeds].sort());
    expect(notebook.content(seeds).tags).toEqual(['tools']);
    expect(() => notebook.changeTags([{ from: 'garden', to: 'garden/x' }])).toThrow(
      /inside itself/,
    );
  });
});
