/**
 * Open Random Note (PEN-373) in the Mac app and the web: a note of the notebook picked at random,
 * optionally from a folder (and its subfolders) or a tag (and those under it). Bases and plugins'
 * items are no notes here; daily and weekly notes are.
 */
import { folderAndBelow, pickRandomNote } from '@penmoss/core/random-note';
import type { Source } from '../sources/registry';

export function randomNoteOf(
  source: Source,
  filter: {
    readonly except?: string | null;
    readonly folderId?: string | null;
    readonly tag?: string | null;
  } = {},
): string | null {
  const { folders, notes } = source.workspace.getState().snapshot;
  const folderOf = new Map(notes.map((entry) => [entry.id, entry.folderId]));
  const candidates = source.notes
    .list()
    .filter(
      (entry) =>
        entry.kind === undefined ||
        entry.kind === 'note' ||
        entry.kind === 'daily' ||
        entry.kind === 'weekly',
    )
    .map((entry) => ({ id: entry.id, folderId: folderOf.get(entry.id) ?? null, tags: entry.tags }));
  return pickRandomNote(candidates, {
    except: filter.except ?? null,
    folders: filter.folderId ? folderAndBelow(filter.folderId, folders) : null,
    tag: filter.tag ?? null,
  });
}
