/**
 * Edit Options… in a notebook's notes (PEN-267, B6): a renamed option's new text and a deleted
 * option gone, in every note whose property of that name holds it, Trash included, so a restore
 * never brings an old option back. Open notes change in their editor's replica, the rest in the
 * local store, as tag changes do.
 */
import { optionValuesOf, type PropertyValue } from '@penmoss/core/properties';
import { readProperty, remapPropertyOptions } from '@penmoss/model/properties';
import type { LocalNotes } from './service-types';
import { editNoteDoc, type NoteDoc, type TagChangesHost } from './tag-changes';

/** What Edit Options… needs of the notes service: the tag changes' host, with the notes' values. */
export interface OptionChangesHost extends Omit<TagChangesHost, 'listed'> {
  readonly listed: () => Iterable<{
    readonly id: string;
    readonly properties?: Readonly<Record<string, PropertyValue>>;
  }>;
  /**
   * The notes open in an editor, as their replicas hold them now: an option just picked there is
   * in neither the store nor the list until the note saves (PEN-402).
   */
  readonly openNotes: () => Iterable<{ readonly id: string; readonly doc: NoteDoc }>;
}

/** The ids of the notes (stored, listed or open) whose `name` holds any of `values`. */
async function holding(
  host: OptionChangesHost,
  store: LocalNotes,
  name: string,
  values: ReadonlySet<string>,
): Promise<Set<string>> {
  const holds = (value: PropertyValue | undefined) =>
    value !== undefined && optionValuesOf(value).some((each) => values.has(each));
  const has = (properties: Readonly<Record<string, PropertyValue>> | undefined) =>
    holds(properties?.[name]);
  const out = new Set<string>();
  for (const meta of await store.listMeta()) {
    if (!host.isReserved(meta.noteId) && has(meta.properties)) out.add(meta.noteId);
  }
  for (const entry of host.listed()) if (has(entry.properties)) out.add(entry.id);
  for (const note of host.openNotes()) if (holds(readProperty(note.doc, name))) out.add(note.id);
  return out;
}

/**
 * Renames (`renames`: old text → new) and deletes (`deleted`) options of property `name` in every
 * note that holds them. Returns the notes changed.
 */
export async function changeOptions(
  host: OptionChangesHost,
  name: string,
  renames: Readonly<Record<string, string>>,
  deleted: ReadonlySet<string>,
): Promise<string[]> {
  const touched = new Set([...Object.keys(renames), ...deleted]);
  if (touched.size === 0) return [];
  const store = await host.localStore();
  const changed: string[] = [];
  for (const id of await holding(host, store, name, touched)) {
    const did = await editNoteDoc(host, store, id, (doc) =>
      remapPropertyOptions(doc, name, renames, deleted),
    );
    if (did) changed.push(id);
  }
  await host.refreshLocal();
  return changed;
}
