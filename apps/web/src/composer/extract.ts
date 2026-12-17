/**
 * Extract to New Note (PEN-373): the new note's body, from the editor's extracted document. The
 * codec and the model load lazily, as they do for templates and captures.
 */
import type { Notes } from '../notes/service';

export async function fillExtracted(notes: Notes, id: string, body: unknown): Promise<void> {
  const [{ writeBody }, { schema }] = await Promise.all([
    import('@penmoss/model/templates'),
    import('@penmoss/core/schema'),
  ]);
  const node = schema.nodeFromJSON(body);
  await notes.editNote(id, (doc) => {
    writeBody(doc, node);
  });
}
