/**
 * Rename… and Delete… on the Properties page (PEN-377): a property renamed or removed in every
 * note of a notebook that has it, Trash included so a restore never brings it back, and a rename
 * in every base that names it (its columns, sorts, groups, filters and formulas), a ```base block
 * in a note included (PEN-375). Open notes
 * change in their editor's replica, the rest in the local store, as tag changes do. The engine
 * does the same for agents and Android (`rename_property`, `delete_property`).
 */
import { baseYaml, parseBaseYaml, renameInBase } from '@penmoss/core/bases';
import type { PropertyValue } from '@penmoss/core/properties';
import { readBase, writeBase } from '@penmoss/model/base';
import { rewriteCodeBlocks } from '@penmoss/model/code-blocks';
import { readProperty, removeProperty, renameProperty } from '@penmoss/model/properties';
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

/** What a rename changed: notes and bases, and the notes that had both names (left as they are). */
export interface PropertyRenamed {
  readonly notes: readonly string[];
  readonly bases: readonly string[];
  readonly skipped: readonly string[];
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

/** Renames property `from` to `to` in every note that has it and every base that names it. */
export async function renamePropertyEverywhere(
  host: PropertyChangesHost,
  from: string,
  to: string,
): Promise<PropertyRenamed> {
  const store = await host.localStore();
  const found = await holders(host, store, from);
  const notes: string[] = [];
  const skipped: string[] = [];
  for (const id of found.notes) {
    let had = false;
    const did = await editNoteDoc(host, store, id, (doc) => {
      had = true;
      return renameProperty(doc, from, to);
    });
    if (did) notes.push(id);
    else if (had) skipped.push(id);
  }
  const bases: string[] = [];
  for (const id of found.bases) {
    const did = await editNoteDoc(host, store, id, (doc) => {
      const next = renameInBase(readBase(doc), from, to);
      if (!next) return false;
      writeBase(doc, next);
      return true;
    });
    if (did) bases.push(id);
  }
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
    const did = await editNoteDoc(host, store, id, (doc) => renameInBaseBlocks(doc, from, to) > 0);
    if (did && !bases.includes(id)) bases.push(id);
  }
  await host.refreshLocal();
  return { notes, bases, skipped };
}

/** Renames the property in each ```base block of a note; a block it can't read stays as it is. */
function renameInBaseBlocks(doc: Y.Doc, from: string, to: string): number {
  return rewriteCodeBlocks(doc, 'base', (yaml) => {
    const parsed = parseBaseYaml(yaml, () => 'view');
    if (parsed.problems.length) return null;
    const next = renameInBase(parsed.definition, from, to);
    return next ? baseYaml(next) : null;
  });
}

/** Removes property `name` from every note that has it. Returns the notes changed. */
export async function deletePropertyEverywhere(
  host: PropertyChangesHost,
  name: string,
): Promise<string[]> {
  const store = await host.localStore();
  const changed: string[] = [];
  for (const id of (await holders(host, store, name)).notes) {
    const did = await editNoteDoc(host, store, id, (doc) => {
      if (readProperty(doc, name) === undefined) return false;
      removeProperty(doc, name);
      return true;
    });
    if (did) changed.push(id);
  }
  await host.refreshLocal();
  return changed;
}
