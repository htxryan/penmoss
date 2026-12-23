/**
 * File → Import Obsidian Vault… (PEN-208 T5, A1759): the chosen folder as core's `Vault`, the
 * notes and bases an earlier run brought in from it, the bundle taken into the notebook, and
 * `.obsidian/types.json` into its property schema (PEN-273), as `LocalNotebook.importObsidian`
 * does for the CLI.
 *
 * The folder comes from the page's folder picker (`<input webkitdirectory>`), so the Mac app and
 * a browser import the same way; a file is read only when the converter asks for it.
 */
import {
  importedBefore,
  newPropertyTypes,
  planObsidianImport,
  type ImportedBefore,
  type ObsidianPlan,
  type Vault,
} from '@penmoss/core/obsidian';
import type { TransferBundle } from '@penmoss/model/bundle';
import { obsidianBundle, readObsidianSource } from '@penmoss/model/obsidian';
import { crossedNote, type CrossedNote } from '@penmoss/model/property-carry';
import { recordFromUpdates } from '@penmoss/model/records';
import { ulid } from '@penmoss/core/ids';
import { folderPath } from '@penmoss/core/workspace';
import * as Y from '@y/y';
import type { Notes } from '../notes';
import type { Workspace } from './service';
import type { NotebookServices } from './transfer';

/** What an import needs of a notebook: a transfer's, and its folders and notes as they are. */
export interface ImportServices extends NotebookServices {
  readonly notes: NotebookServices['notes'] & Pick<Notes, 'trash'>;
  readonly workspace: NotebookServices['workspace'] &
    Pick<Workspace, 'getState' | 'setPropertySchemaEntry'>;
}

/** What the folder picker gave: each file with the path under the chosen folder's name. */
export function vaultFromFiles(files: readonly File[]): Vault | null {
  const first = files[0]?.webkitRelativePath ?? '';
  const name = first.split('/')[0] ?? '';
  if (!name) return null;
  const byPath = new Map<string, File>();
  for (const file of files) {
    const path = file.webkitRelativePath.split('/').slice(1).join('/');
    if (path) byPath.set(path, file);
  }
  return {
    name,
    entries: [...byPath].map(([path, file]) => ({
      path,
      size: file.size,
      created: file.lastModified,
    })),
    read: async (path) => {
      const file = byPath.get(path);
      if (!file) throw new Error(`No file ${path}`);
      return new Uint8Array(await file.arrayBuffer());
    },
  };
}

/** What the dialog says it found, before the import: notes, their folders, bases, other files. */
export function vaultCounts(vault: Vault): {
  readonly notes: number;
  readonly folders: number;
  readonly bases: number;
  readonly files: number;
} {
  const visible = vault.entries.filter(
    (entry) => !entry.path.split('/').some((part) => part.startsWith('.')),
  );
  const notes = visible.filter((entry) => /\.md$/i.test(entry.path));
  const folders = new Set(
    notes
      .filter((entry) => entry.path.includes('/'))
      .map((entry) => entry.path.replace(/\/[^/]*$/, '')),
  );
  const bases = visible.filter((entry) => /\.base$/i.test(entry.path)).length;
  return {
    notes: notes.length,
    folders: folders.size,
    bases,
    files: visible.length - notes.length - bases,
  };
}

/**
 * The notes and folders an earlier run brought in from the vault named `vault`: those in Trash too
 * (A1759), which the tree no longer lists, so a second run does not bring back what was deleted.
 */
async function before(services: ImportServices, vault: string): Promise<ImportedBefore> {
  const snapshot = services.workspace.getState().snapshot;
  const parents = new Map(snapshot.folders.map((folder) => [folder.id, folder.parentId]));
  const sources: { id: string; path: string; folder: string | null }[] = [];
  const trashed = (await services.notes.trash()).map((note) => ({
    id: note.id,
    // Its folder says where the vault's folders are only while that folder is here.
    folderId: note.folderId && parents.has(note.folderId) ? note.folderId : null,
  }));
  for (const note of [...snapshot.notes, ...trashed]) {
    const state = await services.notes.stateOf(note.id);
    if (!state) continue;
    const doc = new Y.Doc();
    try {
      Y.applyUpdate(doc, state);
      const source = readObsidianSource(doc);
      if (source?.vault === vault)
        sources.push({ id: note.id, path: source.path, folder: note.folderId });
    } finally {
      doc.destroy();
    }
  }
  return importedBefore(sources, (id) => parents.get(id) ?? null);
}

/**
 * Takes an import's bundle into the notebook, as the engine's `take` does: folders (a parent not
 * in the bundle is a folder already here), files, then each note as it is, under its own id.
 */
async function takeBundle(
  to: ImportServices,
  bundle: TransferBundle,
  now: Date,
): Promise<{ readonly notes: string[]; readonly missingFiles: number }> {
  const existing = new Set(to.workspace.getState().snapshot.folders.map((folder) => folder.id));
  const placed = new Map<string, string>();
  const place = (parent: string | null) =>
    parent === null ? null : (placed.get(parent) ?? (existing.has(parent) ? parent : null));
  for (const folder of bundle.folders) {
    placed.set(folder.id, to.workspace.createFolder(folder.name, place(folder.parent)));
  }
  let missingFiles = bundle.missingFiles;
  for (const [path, bytes] of Object.entries(bundle.files)) {
    if (!(await to.notes.attachments.copyIn(path, new Uint8Array(bytes)))) missingFiles++;
  }
  const notes: string[] = [];
  const crossed: CrossedNote[] = [];
  for (const note of bundle.notes) {
    const record = recordFromUpdates(note.id, [note.state], {
      unsynced: true,
      updatedAt: now.getTime(),
    });
    const id = to.notes.addCopy(record);
    to.workspace.registerNote(id, place(note.parent));
    notes.push(id);
    crossed.push(crossedNote(record));
  }
  to.workspace.carryPropertyTypes({}, crossed, to.notes.list());
  return { notes, missingFiles };
}

export interface ObsidianImport {
  readonly plan: ObsidianPlan;
  /** The notes made, in the vault's order. */
  readonly notes: readonly string[];
  /** The bases made (PEN-273), in the vault's order. */
  readonly bases: readonly string[];
  readonly missingFiles: number;
}

/** Imports `vault` into the notebook `to`: only its notes not imported there before. */
export async function importObsidian(
  to: ImportServices,
  vault: Vault,
  progress?: (done: number, total: number) => void,
  now: () => Date = () => new Date(),
): Promise<ObsidianImport> {
  const earlier = await before(to, vault.name);
  const snapshot = to.workspace.getState().snapshot;
  const root = earlier.folders.get('');
  const rootPath = root ? folderPath(snapshot.folders, root) : null;
  const plan = await planObsidianImport(vault, {
    newId: () => ulid(now().getTime()),
    before: earlier,
    ...(rootPath ? { rootPath } : {}),
    ...(progress ? { progress } : {}),
  });
  const taken = await takeBundle(to, obsidianBundle(plan, { now: now() }), now());
  // `.obsidian/types.json`: a type for each property the notebook doesn't type yet.
  for (const [name, type] of newPropertyTypes(plan, snapshot.propertySchema ?? {})) {
    to.workspace.setPropertySchemaEntry(name, { type });
  }
  const bases = new Set(plan.bases.map((base) => base.id));
  return {
    plan,
    notes: taken.notes.filter((id) => !bases.has(id)),
    bases: taken.notes.filter((id) => bases.has(id)),
    missingFiles: taken.missingFiles,
  };
}
