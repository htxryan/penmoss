/**
 * What is typed just before a note closes. While typing, a write reuses the note's text for up to
 * two seconds (T16), so the stored text can be behind the document; the closing write catches up.
 * Search and Backlinks read a note again only when its record's time changed.
 */
import { appendMarkdown } from '@penmoss/model/capture';
import { expect, it } from 'vitest';
import { SearchService } from '../../src/search/service';
import { testNotes } from './support/local-sources';
import { memoryNotes } from './support/memory-notes';

it('are found, though the text typed before them was read a moment earlier', async () => {
  const store = memoryNotes();
  const notes = testNotes(store, { persistStorage: () => Promise.resolve(true) });
  await notes.start();
  const search = new SearchService({
    store: () => notes.openLocal(),
    workspace: () => ({ folders: [], notes: [] }),
  });
  const id = notes.create(new Date(), { title: 'Identifier Only' });
  await notes.settled(id);

  const note = notes.openNote(id);
  await note.ready;
  appendMarkdown(note.replica.doc, 'Uses');
  await note.flush();
  await new Promise((resolve) => setTimeout(resolve, 5));
  appendMarkdown(note.replica.doc, 'my_Plan');
  await note.flush();
  const behind = store.records.get(id)!;
  expect(behind.text).not.toContain('my_Plan');
  await search.refresh();

  note.close();
  await notes.settled(id);
  const closed = store.records.get(id)!;
  expect(closed.text).toContain('my_Plan');
  expect(closed.updatedAt).toBeGreaterThan(behind.updatedAt);
  search.invalidate();
  const texts = await search.texts();
  expect(texts?.find((each) => each.noteId === id)?.text).toContain('my_Plan');
  notes.stop();
});
