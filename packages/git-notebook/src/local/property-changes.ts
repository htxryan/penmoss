/**
 * Rename… and Delete… for a property across the notebook (PEN-377), as `rename_property` and
 * `delete_property` and the phone's Properties screen do them, each with an undo id for the
 * app's Undo while this notebook is open.
 */
import { propertyNameProblem, type PropertySchemaEntry } from '@penmoss/core/properties';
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
import { readPropertySchema, setPropertySchemaEntry } from '@penmoss/model/workspace';
import { LocalError, type NoteCatalog } from './catalog';

/** How many of the app's property changes keep their Undo (the latest; the toast offers it briefly). */
const UNDOS_KEPT = 20;

/** What one change did, enough to undo it: each note's and base's log, and the schema before. */
interface DonePropertyChange {
  readonly notes: ReadonlyMap<string, PropertyEditLog>;
  readonly bases: ReadonlyMap<string, BaseEditLog>;
  readonly schema: Readonly<Record<string, PropertySchemaEntry | null>>;
}

/** Rename…'s answer: the notes changed, the bases, the notes that kept their own `to`, and Undo. */
export interface PropertyRenamed {
  readonly from: string;
  readonly to: string;
  readonly notes: string[];
  readonly bases: string[];
  readonly kept: string[];
  readonly undo: string;
}

/** A change's reply without its undo id: the app's toast's alone, never an agent's or the CLI's. */
export function withoutUndo<T extends { readonly undo: string }>(reply: T): Omit<T, 'undo'> {
  return Object.fromEntries(Object.entries(reply).filter(([key]) => key !== 'undo')) as Omit<
    T,
    'undo'
  >;
}

export class LocalPropertyChanges {
  /** The app's latest property changes, by their undo id, oldest first. */
  private readonly done = new Map<string, DonePropertyChange>();
  private undoCount = 0;

  constructor(private readonly notes: NoteCatalog) {}

  /**
   * Renames a property in every note that has it, Trash included so a restore never brings the
   * old name back, with its type and options, and in every base that names it, a ```base block in
   * a note too (PEN-375). A note that already has the new name merges the two values: equal ones,
   * lists joined, one empty; a clash keeps the new name's value (the old is in its history) and
   * is listed in `kept`.
   */
  renameProperty(input: { readonly from: unknown; readonly to: unknown }): PropertyRenamed {
    const from = typeof input.from === 'string' ? input.from.trim() : '';
    const to = typeof input.to === 'string' ? input.to.trim() : '';
    if (!from) throw new LocalError(422, 'invalid_name', 'from is the property’s name now');
    if (propertyNameProblem(to) !== null)
      throw new LocalError(422, 'invalid_name', `“${to}” can’t be a property’s name`);
    if (from === to)
      throw new LocalError(400, 'invalid_request', 'The property already has that name');
    const logs = new Map<string, PropertyEditLog>();
    const kept: string[] = [];
    for (const note of this.notes.all({ items: true })) {
      if (note.properties[from] === undefined) continue;
      const done = renameMergingProperty(this.notes.require(note.id).doc, from, to);
      if (!done) continue;
      logs.set(note.id, done.log);
      if (done.outcome === 'kept') kept.push(note.id);
    }
    const workspace = this.notes.workspace;
    const schema = readPropertySchema(workspace);
    const before = { [from]: schema[from] ?? null, [to]: schema[to] ?? null };
    const entry = schema[from];
    if (entry) {
      if (!schema[to]) setPropertySchemaEntry(workspace, to, entry);
      setPropertySchemaEntry(workspace, from, null);
    }
    const bases = new Map<string, BaseEditLog>();
    for (const info of this.notes.all({ bases: true })) {
      if (info.kind !== 'base') continue;
      const log = renamePropertyInBaseNote(this.notes.require(info.id).doc, from, to);
      if (log) bases.set(info.id, log);
    }
    // A base written in a note: only notes whose text names the property are opened.
    for (const note of this.notes.all({ items: true })) {
      if (!note.text.includes(from)) continue;
      const log = renamePropertyInBaseBlocks(this.notes.require(note.id).doc, from, to);
      if (log) bases.set(note.id, log);
    }
    const undo = this.keep({ notes: logs, bases, schema: before });
    return { from, to, notes: [...logs.keys()], bases: [...bases.keys()], kept, undo };
  }

  /**
   * Removes a property from every note that has it, Trash included, and its type and options.
   * The notes stay; a base that names it shows it empty.
   */
  deleteProperty(input: { readonly name: unknown }): {
    name: string;
    notes: string[];
    undo: string;
  } {
    const name = typeof input.name === 'string' ? input.name.trim() : '';
    if (!name) throw new LocalError(422, 'invalid_name', 'name is the property’s name');
    const logs = new Map<string, PropertyEditLog>();
    for (const note of this.notes.all({ items: true })) {
      if (note.properties[name] === undefined) continue;
      const log = removePropertyLogged(this.notes.require(note.id).doc, name);
      if (log) logs.set(note.id, log);
    }
    const workspace = this.notes.workspace;
    const entry = readPropertySchema(workspace)[name] ?? null;
    if (entry) setPropertySchemaEntry(workspace, name, null);
    const undo = this.keep({ notes: logs, bases: new Map(), schema: { [name]: entry } });
    return { name, notes: [...logs.keys()], undo };
  }

  /**
   * Undo for a rename or delete (the app's toast): each note and base put back where it is still
   * as the change left it, and the types and options as they were. Returns the notes and bases
   * put back; refused once the undo is gone.
   */
  undoPropertyChange(undo: string): { notes: string[]; bases: string[] } {
    const done = this.done.get(undo);
    if (!done) throw new LocalError(404, 'not_found', 'That change can no longer be undone');
    this.done.delete(undo);
    const notes: string[] = [];
    for (const [id, log] of done.notes) {
      const doc = this.docOf(id);
      if (doc && revertPropertyEdit(doc, log)) notes.push(id);
    }
    const bases: string[] = [];
    for (const [id, log] of done.bases) {
      const doc = this.docOf(id);
      if (doc && revertBaseEdit(doc, log)) bases.push(id);
    }
    for (const [name, entry] of Object.entries(done.schema)) {
      setPropertySchemaEntry(this.notes.workspace, name, entry);
    }
    return { notes, bases };
  }

  private keep(change: DonePropertyChange): string {
    const undo = String(++this.undoCount);
    this.done.set(undo, change);
    while (this.done.size > UNDOS_KEPT) this.done.delete(this.done.keys().next().value!);
    return undo;
  }

  /** A note's document, or null when it is gone (deleted for good since). */
  private docOf(id: string) {
    try {
      return this.notes.require(id).doc;
    } catch (error) {
      if (error instanceof LocalError) return null;
      throw error;
    }
  }
}
