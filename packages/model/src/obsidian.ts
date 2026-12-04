/**
 * An Obsidian vault's import plan (`@penmoss/core/obsidian`, PEN-208 T4) as a bundle the
 * notebook takes in: each planned note built as its Yjs document, with its title, created time,
 * tags, properties, description and where it came from (`import/obsidian`, never rendered), and
 * each planned base (PEN-273) as a base's document with its definition.
 */
import { OBSIDIAN_SOURCE, type ObsidianPlan } from '@penmoss/core/obsidian';
import { docToDelta } from '@y/prosemirror';
import * as Y from '@y/y';
import { writeBase } from './base';
import type { BundleNote, TransferBundle } from './bundle';
import { setHandDescription } from './description';
import { initNote, isoWithOffset, NOTE_META } from './note';
import { replaceProperties } from './properties';
import { NOTE_ROOT } from './replica';
import { setFrontmatterTag } from './tags';

/** Where an imported note came from: its vault's name and its path there. */
export interface ObsidianSource {
  readonly vault: string;
  readonly path: string;
}

/** The vault and path a note was imported from, or null for a note made in Penmoss. */
export function readObsidianSource(doc: Y.Doc): ObsidianSource | null {
  const value: unknown = doc.get(NOTE_META).getAttr(OBSIDIAN_SOURCE);
  if (!value || typeof value !== 'object') return null;
  const { vault, path } = value as Record<string, unknown>;
  return typeof vault === 'string' && typeof path === 'string' ? { vault, path } : null;
}

/**
 * The plan's notes, bases and folders as a bundle, each new (`fresh`) under the plan's id. The
 * bases come after the notes.
 */
export function obsidianBundle(
  plan: ObsidianPlan,
  options: { readonly now?: Date } = {},
): TransferBundle {
  const now = options.now ?? new Date();
  const notes: BundleNote[] = plan.notes.map((note) => {
    const doc = new Y.Doc();
    try {
      doc.transact(() => {
        const created = isoWithOffset(note.created === null ? now : new Date(note.created));
        initNote(doc, { id: note.id, created, kind: 'note' }, note.title);
        for (const tag of note.tags) setFrontmatterTag(doc, tag, true);
        if (note.properties.length > 0) replaceProperties(doc, note.properties);
        if (note.description) setHandDescription(doc, note.description);
        doc.get(NOTE_META).setAttr(OBSIDIAN_SOURCE, { vault: plan.vault, path: note.path });
        doc.get(NOTE_ROOT).applyDelta(docToDelta(note.body));
      });
      return {
        id: note.id,
        title: note.title,
        parent: note.folder,
        state: Y.encodeStateAsUpdate(doc),
        fresh: true,
      };
    } finally {
      doc.destroy();
    }
  });
  for (const base of plan.bases) {
    const doc = new Y.Doc();
    try {
      doc.transact(() => {
        const created = isoWithOffset(base.created === null ? now : new Date(base.created));
        initNote(doc, { id: base.id, created, kind: 'base' }, base.title);
        writeBase(doc, base.definition);
        doc.get(NOTE_META).setAttr(OBSIDIAN_SOURCE, { vault: plan.vault, path: base.path });
      });
      notes.push({
        id: base.id,
        title: base.title,
        parent: base.folder,
        state: Y.encodeStateAsUpdate(doc),
        fresh: true,
      });
    } finally {
      doc.destroy();
    }
  }
  return {
    folders: plan.folders.map((folder) => ({
      id: folder.key,
      name: folder.name,
      parent: folder.parent,
      sortMode: 'manual' as const,
    })),
    notes,
    files: Object.fromEntries(plan.files),
    missingFiles: 0,
  };
}
