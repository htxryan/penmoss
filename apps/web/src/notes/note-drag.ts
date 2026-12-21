/**
 * The drag types a note (or selection of notes) carries out of Notebooks and Recent Notes
 * (T53 item 10): dropped on Quick Access, it pins the note(s) there in tree order.
 */
import { bestEffort } from '@penmoss/core/best-effort';

export const NOTE_DRAG_TYPE = 'application/x-penmoss-note';

/** JSON array of note ids when dragging several selected notes together. */
export const NOTES_DRAG_TYPE = 'application/x-penmoss-notes';

/** Reads the dragged note id(s) from a drop event, preferring a multi-note payload when present. */
export function draggedNoteIds(dataTransfer: DataTransfer): string[] {
  const many = dataTransfer.getData(NOTES_DRAG_TYPE);
  if (many) {
    const ids = bestEffort(() => {
      const parsed: unknown = JSON.parse(many);
      return Array.isArray(parsed)
        ? parsed.filter((id): id is string => typeof id === 'string' && id.length > 0)
        : [];
    });
    if (ids && ids.length > 0) return ids;
  }
  const single = dataTransfer.getData(NOTE_DRAG_TYPE);
  return single ? [single] : [];
}
