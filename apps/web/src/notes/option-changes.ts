/**
 * Edit Options… in a notebook's notes (PEN-267, B6): a renamed option's new text and a deleted
 * option gone, in every note whose property of that name holds it, Trash included, so a restore
 * never brings an old option back. Open notes change in their editor's replica, the rest in the
 * local store, as tag changes do.
 */
import { optionValuesOf, type PropertyValue } from '@penmoss/core/properties';
import { remapPropertyOptions } from '@penmoss/model/properties';
import type { LocalNotes } from './service-types';
import { editNoteDoc, type TagChangesHost } from './tag-changes';

/** What Edit Options… needs of the notes service: the tag changes' host, with the notes' values. */
export interface OptionChangesHost extends Omit<TagChangesHost, 'listed'> {
  readonly listed: () => Iterable<{
    readonly id: string;
    readonly properties?: Readonly<Record<string, PropertyValue>>;
  }>;
  /** The notes open in an editor: a value picked a moment ago is in their replica, not stored yet. */
  readonly openIds: () => Iterable<string>;
}

/** The ids of the notes (stored or open) whose `name` holds any of `values`. */
async function holding(
  host: OptionChangesHost,
  store: LocalNotes,
  name: string,
  values: ReadonlySet<string>,
): Promise<Set<string>> {
  const has = (properties: Readonly<Record<string, PropertyValue>> | undefined) => {
    const value = properties?.[name];
    return value !== undefined && optionValuesOf(value).some((each) => values.has(each));
  };
  const out = new Set<string>();
  for (const meta of await store.listMeta()) {
    if (!host.isReserved(meta.noteId) && has(meta.properties)) out.add(meta.noteId);
  }
  for (const entry of host.listed()) if (has(entry.properties)) out.add(entry.id);
  // An open note is asked too: its replica may hold an option the list and the store don't have
  // yet, and remapPropertyOptions leaves a note that holds none of them as it is.
  for (const id of host.openIds()) out.add(id);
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
