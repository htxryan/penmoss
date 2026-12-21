/**
 * Note record construction and one-off stored-record readers (T16, T19, PEN-27, PEN-296): keeps
 * Yjs document creation and periodic-note initialization out of `Notes` (`service.ts`).
 */
import type { BaseDefinition } from '@penmoss/core/bases';
import type { DocJson } from '@penmoss/core/links';
import type { PeriodKind } from '@penmoss/core/periodic';
import { writeBase } from '@penmoss/model/base';
import { itemSearchText, setItemExt, writeItemText, type PluginKind } from '@penmoss/model/item';
import { initNote, isoWithOffset, type NoteKind } from '@penmoss/model/note';
import { type NoteRecord, valuesField } from '@penmoss/model/record';
import { createdOf, linksField, newRev, recordFromUpdates } from '@penmoss/model/records';
import { bodyJson, createYjs14Replica } from '@penmoss/model/yjs14';

/** A new plugin item (PEN-296): its kind, the extension it renders with, its first text files. */
export interface NewItem {
  readonly kind: PluginKind;
  readonly ext: string;
  readonly files: Readonly<Record<string, string>>;
}

/** Builds the initial `NoteRecord` for a new note, base, or plugin item. */
export function buildNewNoteRecord(input: {
  readonly id: string;
  readonly now: Date;
  readonly title: string;
  readonly kind: NoteKind;
  readonly assignedKey: string | null;
  readonly base?: BaseDefinition;
  readonly item?: NewItem;
}): NoteRecord {
  const replica = createYjs14Replica();
  try {
    initNote(
      replica.doc,
      {
        id: input.id,
        ...(input.assignedKey ? { key: input.assignedKey } : {}),
        created: isoWithOffset(input.now),
        kind: input.kind,
      },
      input.title,
    );
    if (input.base) writeBase(replica.doc, input.base);
    if (input.item) {
      setItemExt(replica.doc, input.item.ext);
      for (const [path, text] of Object.entries(input.item.files)) {
        writeItemText(replica.doc, path, text);
      }
    }
    return {
      noteId: input.id,
      engine: replica.engine,
      update: replica.encodeStateAsUpdate(),
      stateVector: replica.encodeStateVector(),
      text: input.item ? itemSearchText(replica.doc) : '',
      title: input.title,
      ...linksField([]),
      ...valuesField({}, input.kind, createdOf(replica.doc), input.assignedKey),
      updatedAt: input.now.getTime(),
      unsynced: true,
      rev: newRev(),
    };
  } finally {
    replica.destroy();
  }
}

/** Reads a stored update's ProseMirror body JSON without keeping a replica open. */
export function bodyJsonFromUpdate(update: Uint8Array): DocJson {
  const replica = createYjs14Replica();
  try {
    replica.applyUpdate(update);
    return bodyJson(replica.doc);
  } finally {
    replica.destroy();
  }
}

/** Builds the deterministic `NoteRecord` for a daily or weekly note (T19, A4). */
export async function buildPeriodicRecord(
  id: string,
  kind: PeriodKind,
  period: string,
  template: string,
  salt: string,
): Promise<NoteRecord> {
  const [{ periodicNote }, codec] = await Promise.all([
    import('@penmoss/model/periodic'),
    import('@penmoss/core'),
  ]);
  const note = periodicNote(codec, kind, period, template, salt);
  return recordFromUpdates(id, [note.update], { unsynced: true });
}
