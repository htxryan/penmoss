/**
 * The notebook the browser app's suite opens (PEN-20): pushed by another device on 29 October
 * 2026 (the test notebook's clock), so an edit time that moves to today is plain to see. Enough
 * tags that the Tags page scrolls, folders two deep, a long note, a checklist and an empty note.
 */
import { setProperty } from '@penmoss/model/properties';
import { setPropertySchemaEntry } from '@penmoss/model/workspace';
import type { NotebookOps } from '../../../../packages/git-notebook/src';

export const TITLES = {
  long: 'Long Note',
  tags: 'Tagged Note',
  tasks: 'Checklist',
  empty: 'Untitled',
} as const;

const TAG_COUNT = 40;

/** Books in Reading, with a Status, for Guided New Base's steps (PEN-274): every one tagged #book. */
export const BOOKS = [
  { title: 'Dune', status: 'Reading', author: 'Frank Herbert', rating: 5 },
  { title: 'Piranesi', status: 'Finished', author: 'Susanna Clarke', rating: 4 },
  { title: 'Middlemarch', status: 'To Read', author: 'George Eliot', rating: 3 },
] as const;

/** The tags on the Tags page: the topics, #idea and #book. */
export const ALL_TAGS = TAG_COUNT + 2;

export function seedNotebook(ops: NotebookOps): void {
  const projects = ops.createFolder({ name: 'Projects', parentId: null });
  const deep = ops.createFolder({ name: 'Deep', parentId: projects });
  const sections = Array.from(
    { length: 30 },
    (_, i) =>
      `## Section ${i}\n\nA paragraph of text with **bold**, a #idea tag and a little more, number ${i}.\n\n- One\n- Two\n`,
  ).join('\n');
  ops.createNote({ title: TITLES.long, markdown: sections, folderId: projects });
  ops.createNote({
    title: TITLES.tags,
    markdown: `Tags to list. ${Array.from({ length: TAG_COUNT }, (_, i) => `#topic${i}`).join(' ')}`,
  });
  ops.createNote({ title: TITLES.tasks, markdown: '- [ ] A task\n- [x] Done', folderId: deep });
  ops.createNote({ title: TITLES.empty });
  setPropertySchemaEntry(ops.workspace, 'status', {
    type: 'select',
    options: [
      { value: 'To Read', colour: 'slate' },
      { value: 'Reading', colour: 'ochre' },
      { value: 'Finished', colour: 'moss' },
    ],
  });
  const reading = ops.createFolder({ name: 'Reading', parentId: null });
  for (const { title, status, author, rating } of BOOKS) {
    const id = ops.createNote({ title, markdown: `A book. #book`, folderId: reading });
    const doc = ops.engine.replica.ensureNote(id);
    setProperty(doc, 'status', status);
    setProperty(doc, 'author', author);
    setProperty(doc, 'rating', rating);
  }
}
