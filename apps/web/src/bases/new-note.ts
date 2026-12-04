/**
 * New Note in a base (PEN-269, B10): the note's properties, set on its document. Where it goes
 * and what it holds are `@penmoss/model/base-edit`'s, shared with Android and agents.
 */
import type { PropertyValue } from '@penmoss/core/properties';
import { setProperty } from '@penmoss/model/properties';

/** Sets the properties on a new note's document. */
export function fillNewNote(
  doc: Parameters<typeof setProperty>[0],
  properties: Readonly<Record<string, PropertyValue>>,
): void {
  for (const [name, value] of Object.entries(properties)) setProperty(doc, name, value);
}
