/**
 * Merge into Note (PEN-373, Note Composer) in the Mac app and the web: the note's text, tags and
 * properties go into another note, every link to it in the notebook points there instead, and the
 * note goes to Trash, where Restore brings it back (its text stays merged too).
 */
import type { MergePlace } from '@penmoss/model/note-composer';
import { createYjs14Replica } from '@penmoss/model/yjs14';
import type { Source } from '../sources/registry';

export async function mergeNotes(
  source: Source,
  fromId: string,
  toId: string,
  place: MergePlace,
): Promise<{ readonly relinked: number }> {
  if (fromId === toId) throw new Error('A note can’t be merged into itself');
  const state = await source.notes.stateOf(fromId);
  if (!state) throw new Error('That note isn’t on this device yet');
  const { mergeNoteInto, retargetLinks } = await import('@penmoss/model/note-composer');
  const from = createYjs14Replica();
  try {
    from.applyUpdate(state);
    await source.notes.editNote(toId, (doc) => mergeNoteInto(doc, from.doc, place));
  } finally {
    from.destroy();
  }
  const title =
    source.notes
      .list()
      .find((entry) => entry.id === toId)
      ?.title.trim() || 'Untitled';
  const linking = source.notes
    .localLinks()
    .filter((note) => note.id !== fromId && note.links.some((link) => link.noteId === fromId))
    .map((note) => note.id);
  let relinked = 0;
  for (const id of linking) {
    await source.notes.editNote(id, (doc) => {
      if (retargetLinks(doc, fromId, toId, title)) relinked += 1;
    });
  }
  const folderId =
    source.workspace.getState().snapshot.notes.find((entry) => entry.id === fromId)?.folderId ??
    null;
  await source.notes.deleteNote(fromId, { folderId });
  return { relinked };
}
