import { ITEM_ID, type Checker } from './checker';
import type { NoteFieldManifest } from './types';

export function parseNoteFields(
  check: Checker,
  root: Record<string, unknown>,
): NoteFieldManifest[] {
  const noteFields: NoteFieldManifest[] = [];
  check.array(root, 'noteFields').forEach((value, i) => {
    const field = `noteFields[${i}]`;
    const record = check.object(value, field);
    if (!record) return;
    const id = check.string(record, 'id', field, {
      max: 40,
      pattern: ITEM_ID,
      patternText: 'must be lower case, such as tokens',
    });
    const title = check.title(record, 'title', field, 30);
    if (id && title) noteFields.push({ id, title });
  });
  check.unique(
    noteFields.map((f) => f.id),
    'noteFields',
  );
  return noteFields;
}
