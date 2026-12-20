/**
 * The sample notes a notebook made on the first run starts with (PEN-211; T69, A1146): the guide,
 * "Welcome to Penmoss", opened when the app opens, and the "Garden Plan" note it links to, with a
 * checklist, a comment thread and a drawing (`@penmoss/model/sample-notes`, which Android's first
 * run writes too).
 */
import { ulid } from '@penmoss/core/ids';
import { isoWithOffset } from '@penmoss/model/note';
import { recordFromUpdates } from '@penmoss/model/records';
import type { GitSource } from '../sources';

/**
 * Writes the sample notes at the top of `source`, once its notes and folders are loaded, and
 * returns the guide's id (null when the notebook already has notes: it was not new after all).
 */
export async function addSampleNotes(
  source: GitSource,
  now: Date = new Date(),
): Promise<string | null> {
  await Promise.all([source.notes.start(), source.workspace.start()]);
  if (source.workspace.getState().snapshot.notes.length > 0) return null;
  // Loaded only now: the drawing's files are some 50 KB the app never needs again.
  const [codec, sample] = await Promise.all([
    import('@penmoss/core'),
    import('@penmoss/model/sample-notes'),
  ]);
  const encoder = new TextEncoder();
  const [scene, svg] = await Promise.all([
    source.notes.attachments.addFile(
      encoder.encode(sample.SAMPLE_DRAWING_SCENE),
      'drawing.excalidraw',
    ),
    source.notes.attachments.addFile(encoder.encode(sample.SAMPLE_DRAWING_SVG), 'drawing.svg'),
  ]);
  const at = now.getTime();
  const notes = sample.sampleNotes(codec, {
    platform: 'mac',
    created: isoWithOffset(now),
    at,
    ids: { guide: ulid(at), garden: ulid(at), thread: ulid(at), comment: ulid(at) },
    drawing: { svg: svg.path, scene: scene.path },
  });
  for (const note of notes) {
    source.notes.addCopy(
      recordFromUpdates(note.id, [note.update], { unsynced: true, updatedAt: at }),
    );
    source.workspace.registerNote(note.id, null);
  }
  await Promise.all(notes.map((note) => source.notes.settled(note.id)));
  return notes[0]!.id;
}
