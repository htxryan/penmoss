/**
 * Rename… and Delete… on the Properties page (PEN-377): a property renamed or removed in every
 * note of a notebook that has it, Trash included so a restore never brings it back, and a rename
 * in every base that names it (its columns, sorts, groups, filters and formulas), a ```base block
 * in a note included (PEN-375), each with its Undo. Open notes change in their editor's replica,
 * the rest in the local store, as tag changes do. The engine does the same for agents and Android
 * (`rename_property`, `delete_property`).
 */
import type { PropertyValue } from '@penmoss/core/properties';
import {
  removePropertyLogged,
  renameMergingProperty,
  revertPropertyEdit,
  type PropertyEditLog,
} from '@penmoss/model/properties';
import {
  renamePropertyInBaseBlocks,
  renamePropertyInBaseNote,
  revertBaseEdit,
  type BaseEditLog,
} from '@penmoss/model/property-bases';
import type * as Y from '@y/y';
import type { LocalNotes } from './service-types';
import { editNoteDoc, type TagChangesHost } from './tag-changes';

/** What a property change needs of the notes service: the tag changes' host, with values. */
export interface PropertyChangesHost extends Omit<TagChangesHost, 'listed'> {
  readonly listed: () => Iterable<{
    readonly id: string;
    readonly kind?: string;
    readonly properties?: Readonly<Record<string, PropertyValue>>;
  }>;
}

/**
 * What a rename changed: the notes and bases, the notes that already had a different value under
 * the new name and kept it (B4), and its Undo, which resolves with the notes it put back.
 */
export interface PropertyRenamed {
  readonly notes: readonly string[];
  readonly bases: readonly string[];
  readonly kept: readonly string[];
  readonly undo: () => Promise<number>;
}

/** What a delete changed, and its Undo. */
export interface PropertyDeleted {
  readonly notes: readonly string[];
  readonly undo: () => Promise<number>;
}

/** The ids of the notes (stored or open) that have property `name`, and of every base. */
async function holders(
  host: PropertyChangesHost,
  store: LocalNotes,
  name: string,
): Promise<{ notes: Set<string>; bases: Set<string> }> {
  const notes = new Set<string>();
  const bases = new Set<string>();
  for (const meta of await store.listMeta()) {
    if (host.isReserved(meta.noteId)) continue;
    if (meta.kind === 'base') bases.add(meta.noteId);
    else if (meta.properties?.[name] !== undefined) notes.add(meta.noteId);
  }
  for (const entry of host.listed()) {
    if (entry.kind === 'base') bases.add(entry.id);
    else if (entry.properties?.[name] !== undefined) notes.add(entry.id);
  }
  return { notes, bases };
}

/**
 * Renames property `from` to `to` in every note that has it, merging into a note's own `to` by
 * Rename…'s rule (`renameMergingProperty`), and in every base that names it, a ```base block in a
 * note too.
 */
export async function renamePropertyEverywhere(
  host: PropertyChangesHost,
  from: string,
  to: string,
): Promise<PropertyRenamed> {
  const store = await host.localStore();
  const found = await holders(host, store, from);
  const notes = new Map<string, PropertyEditLog>();
  const kept: string[] = [];
  for (const id of found.notes) {
    let log: PropertyEditLog | null = null;
    await editNoteDoc(host, store, id, (doc) => {
      const done = renameMergingProperty(doc, from, to);
      if (!done) return false;
      log = done.log;
      if (done.outcome === 'kept') kept.push(id);
      return true;
    });
    if (log) notes.set(id, log);
  }
  const bases = new Map<string, BaseEditLog>();
  const keep = async (id: string, edit: (doc: Y.Doc) => BaseEditLog | null) => {
    let log: BaseEditLog | null = null;
    await editNoteDoc(host, store, id, (doc) => {
      log = edit(doc);
      return log !== null;
    });
    if (log) bases.set(id, log);
  };
  for (const id of found.bases) await keep(id, (doc) => renamePropertyInBaseNote(doc, from, to));
  // A base written in a note: only notes whose text names the property are opened.
  const named = new Set<string>();
  const texts = await store.listTexts?.();
  if (texts) {
    for (const note of texts) if (note.text.includes(from)) named.add(note.noteId);
  } else {
    for (const meta of await store.listMeta()) named.add(meta.noteId);
  }
  for (const entry of host.listed()) if (host.openDoc(entry.id)) named.add(entry.id);
  for (const id of named) {
    if (found.bases.has(id) || host.isReserved(id)) continue;
    await keep(id, (doc) => renamePropertyInBaseBlocks(doc, from, to));
  }
  await host.refreshLocal();
  return {
    notes: [...notes.keys()],
    bases: [...bases.keys()],
    kept,
    undo: async () => {
      let undone = 0;
      for (const [id, log] of notes) {
        if (await editNoteDoc(host, store, id, (doc) => revertPropertyEdit(doc, log))) undone++;
      }
      for (const [id, log] of bases)
        await editNoteDoc(host, store, id, (doc) => revertBaseEdit(doc, log));
      await host.refreshLocal();
      return undone;
    },
  };
}

/** Removes property `name` from every note that has it, with its Undo. */
export async function deletePropertyEverywhere(
  host: PropertyChangesHost,
  name: string,
): Promise<PropertyDeleted> {
  const store = await host.localStore();
  const notes = new Map<string, PropertyEditLog>();
  for (const id of (await holders(host, store, name)).notes) {
    let log: PropertyEditLog | null = null;
    await editNoteDoc(host, store, id, (doc) => {
      log = removePropertyLogged(doc, name);
      return log !== null;
    });
    if (log) notes.set(id, log);
  }
  await host.refreshLocal();
  return {
    notes: [...notes.keys()],
    undo: async () => {
      let undone = 0;
      for (const [id, log] of notes) {
        if (await editNoteDoc(host, store, id, (doc) => revertPropertyEdit(doc, log))) undone++;
      }
      await host.refreshLocal();
      return undone;
    },
  };
}
