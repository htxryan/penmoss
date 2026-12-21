/**
 * Folder MCP tool specs: list, create, rename, move, copy, sort, configure/migrate keys and delete.
 */
import { ulid } from '@penmoss/core/ids';
import type { SortMode } from '@penmoss/core/workspace';
import { LocalError } from '../catalog';
import { placedFolder } from './folder-args';
import {
  FOLDER_ID,
  INTO_FOLDER,
  READ,
  WRITE,
  defaultSpanMerge,
  iso,
  object,
  onNotebook,
  pick,
  type ToolSpec,
} from './shared';

/** What copy_folder and a move or copy of a folder between notebooks answer. */
function transferredFolder(
  taken: { readonly notes: Record<string, string>; readonly folders: Record<string, string> },
  args: Record<string, unknown>,
  id: string,
  folderId: string | null,
): Record<string, unknown> {
  return {
    ...placedFolder(args, taken.folders[id], folderId),
    notes: Object.keys(taken.notes).length,
    folders: Object.keys(taken.folders).length,
    ...('missingFiles' in taken && typeof taken.missingFiles === 'number' && taken.missingFiles > 0
      ? { missingFiles: taken.missingFiles }
      : {}),
  };
}

export const FOLDER_TOOLS: readonly ToolSpec[] = [
  {
    name: 'list_folder',
    title: 'List a folder',
    description:
      'List the folders and notes in a folder, in the order the app shows them. ' +
      'Give folderId, or path (folder names from the top, e.g. "Journal/2026"), or neither for the top level. ' +
      'Folder ids are what create_note, move_note and search_notes take. ' +
      'A base (a saved view over notes, kind "base") is listed with its folder’s notes; read and change it with read_base, query_base and update_base.',
    inputSchema: object({
      folderId: { type: 'string', maxLength: 80, description: 'The folder id.' },
      path: {
        type: 'string',
        maxLength: 1000,
        description: 'The folder path, e.g. "Projects/Garden".',
      },
    }),
    write: false,
    annotations: { ...READ, title: 'List a folder' },
    route: { folder: 'folderId' },
    spans: true,
    handler: (notebook, args) => {
      try {
        const listed = notebook.listFolder(pick(args, ['folderId', 'path']));
        const refName = notebook.refNamer();
        return {
          data: {
            ...listed,
            notes: listed.notes.map((note) => ({
              ...note,
              shortId: refName(note.id),
              updatedAt: iso(note.updatedAt),
              baseVersion: notebook.versionOf(note.id),
            })),
          },
        };
      } catch (error) {
        if (error instanceof LocalError && error.status === 404) {
          return {
            result: 'notFound',
            error: `${error.message}. Call list_folder with no arguments to start at the top.`,
          };
        }
        throw error;
      }
    },
    merge: ({ args, ok, served, skipped }) => {
      if (typeof args['path'] === 'string') {
        // A path names a folder by its names: only the notebooks that have it answer.
        if (ok.length === 1) return onNotebook(ok[0]!.outcome, ok[0]!.notebook.name);
        if (ok.length > 1) {
          return {
            error: `${String(args['path'])} is a folder in more than one notebook (${ok.map((each) => `“${each.notebook.name}”`).join(', ')}): pass notebook to say which.`,
            result: 'invalid',
          };
        }
      }
      const merged = defaultSpanMerge(ok, skipped);
      if ('error' in merged) return merged;
      return {
        ...merged,
        data: {
          ...merged.data,
          notebooks: served.map((each) => ({ name: each.name, tag: each.tag })),
        },
      };
    },
  },
  {
    name: 'create_folder',
    title: 'Create a folder',
    description:
      'Create a folder named name, inside folderId or folderPath (e.g. "Projects/Garden"; from list_folder), or at the top level if neither is given. ' +
      'If a folder of that name (ignoring case) is already there, returns it (created: false) instead of making a second, so retrying is safe. ' +
      'Make nested folders one level at a time. Returns its id.',
    inputSchema: object(
      {
        name: { type: 'string', maxLength: 200, description: 'The folder’s name; no /.' },
        folderId: {
          type: 'string',
          maxLength: 80,
          description: 'The folder to make it in, by its id.',
        },
        folderPath: {
          type: 'string',
          maxLength: 1000,
          description:
            'The folder to make it in, by its path, e.g. "Projects/Garden" (instead of folderId).',
        },
      },
      ['name'],
    ),
    write: true,
    annotations: { ...WRITE, idempotentHint: true, title: 'Create a folder' },
    route: { folder: 'folderId' },
    handler: (notebook, args) => {
      const name = (args['name'] as string).trim();
      if (!name) throw new LocalError(400, 'invalid_request', 'name must not be blank');
      if (name.includes('/')) {
        throw new LocalError(
          400,
          'invalid_request',
          'name is one folder’s name, without /: make nested folders one level at a time (pass folderPath)',
        );
      }
      let parentId = (args['folderId'] as string | undefined) ?? null;
      if (args['folderPath'] !== undefined) {
        parentId =
          notebook.listFolder({ path: args['folderPath'] as string }, 0).folder?.id ?? null;
      }
      const made = notebook.createFolder({ id: ulid(), name, parentId, reuseName: true });
      return { data: { ...made.folder, created: made.status === 201 } };
    },
  },
  {
    name: 'rename_folder',
    title: 'Rename a folder',
    description:
      'Rename a folder (id). Pass expectedName (the name you saw in list_folder) to be refused with folder_changed if someone renamed it since. Its notes and subfolders stay in it.',
    inputSchema: object(
      {
        id: FOLDER_ID,
        name: { type: 'string', maxLength: 200, description: 'The new name.' },
        expectedName: { type: 'string', maxLength: 200, description: 'The name you saw.' },
      },
      ['id', 'name'],
    ),
    write: true,
    annotations: { ...WRITE, idempotentHint: true, title: 'Rename a folder' },
    route: { folder: 'id' },
    handler: (notebook, args) => {
      const name = (args['name'] as string).trim();
      if (!name) throw new LocalError(400, 'invalid_request', 'name must not be blank');
      const expected = args['expectedName'] as string | undefined;
      return {
        data: notebook.patchFolder(args['id'] as string, {
          name,
          ...(expected === undefined ? {} : { expectedName: expected }),
        }),
      };
    },
  },
  {
    name: 'move_folder',
    title: 'Move or reorder a folder',
    description:
      'Move a folder (id, with everything in it) into folderId, or to the top level with folderId null; or reorder it among its siblings with before or after (a sibling folder’s id). ' +
      'Pass expectedFolderId (where you saw it) to be refused with folder_moved if it moved since. A folder cannot move into itself or one of its subfolders.',
    several:
      'Move a folder (id, with everything in it) into folderId, or to the top level with folderId null; or reorder it among its siblings with before or after (a sibling folder’s id). ' +
      'Pass expectedFolderId (where you saw it) to be refused with folder_moved if it moved since. A folder cannot move into itself or one of its subfolders. ' +
      'A folderId of another notebook, or toNotebook, moves it there with everything in it: its notes become new notes with new ids, and the originals go to Trash.',
    inputSchema: object(
      {
        id: FOLDER_ID,
        folderId: INTO_FOLDER('to move it into'),
        expectedFolderId: INTO_FOLDER('you saw it in'),
        before: {
          type: 'string',
          maxLength: 80,
          description: 'Put it just before this sibling folder.',
        },
        after: {
          type: 'string',
          maxLength: 80,
          description: 'Put it just after this sibling folder.',
        },
      },
      ['id'],
    ),
    write: true,
    annotations: { ...WRITE, idempotentHint: true, title: 'Move or reorder a folder' },
    route: { folder: 'id', sameNotebook: ['before', 'after'] },
    transfer: {
      what: 'folder',
      into: 'folderId',
      move: true,
      rejectAcross: ['before', 'after', 'expectedFolderId'],
    },
    handler: (notebook, args) => {
      const before = args['before'] as string | undefined;
      const after = args['after'] as string | undefined;
      if (before !== undefined && after !== undefined) {
        throw new LocalError(400, 'invalid_request', 'Pass before or after, not both');
      }
      const moving = Object.hasOwn(args, 'folderId');
      if (!moving && before === undefined && after === undefined) {
        throw new LocalError(
          400,
          'invalid_request',
          'Pass folderId to move the folder, or before or after to reorder it',
        );
      }
      const expecting = Object.hasOwn(args, 'expectedFolderId');
      return {
        data: notebook.patchFolder(args['id'] as string, {
          ...(moving ? { parentId: args['folderId'] as string | null, changeParent: true } : {}),
          ...(expecting
            ? { expectParent: true, expectedParentId: args['expectedFolderId'] as string | null }
            : {}),
          ...(before !== undefined ? { place: { before } } : {}),
          ...(after !== undefined ? { place: { after } } : {}),
        }),
      };
    },
  },
  {
    name: 'copy_folder',
    title: 'Copy a folder',
    description:
      'Copy a folder (id) with everything in it into folderId, or to the top level with folderId null or left out: its subfolders, and each note as a new note with its own id, links between the copied notes pointing at the copies. Notes in Trash stay behind. ' +
      'Pass tags: false to leave the notes’ tags behind. Returns the copy’s id, the folderId it is in, and how many notes and folders were copied.',
    inputSchema: object(
      {
        id: FOLDER_ID,
        folderId: INTO_FOLDER('to copy it into (or left out)'),
        tags: { type: 'boolean', description: 'Copy the notes’ tags too (default true).' },
      },
      ['id'],
    ),
    write: true,
    annotations: { ...WRITE, title: 'Copy a folder' },
    route: { folder: 'id' },
    transfer: { what: 'folder', into: 'folderId', move: false },
    handler: async (notebook, args) => {
      const id = args['id'] as string;
      const folderId = (args['folderId'] as string | null | undefined) ?? null;
      const copied = await notebook.copyItems({ folders: [id] }, folderId, {
        tags: args['tags'] !== false,
      });
      return { data: transferredFolder(copied, args, id, folderId) };
    },
  },
  {
    name: 'set_folder_sort',
    title: 'Set a folder’s sort order',
    description:
      'How a folder lists its notes and subfolders in the apps: manual (your order), alpha (A–Z) or modified (latest first). folderId null is the top level.',
    inputSchema: object(
      {
        folderId: {
          type: ['string', 'null'],
          description: 'The folder; null for the top level.',
        },
        sortMode: {
          type: 'string',
          enum: ['manual', 'alpha', 'modified'],
          description: 'The order.',
        },
      },
      ['folderId', 'sortMode'],
    ),
    write: true,
    annotations: { ...WRITE, idempotentHint: true, title: 'Set a folder’s sort order' },
    route: { folder: 'folderId' },
    handler: (notebook, args) => {
      const sortMode = args['sortMode'] as SortMode;
      const folderId = args['folderId'] as string | null;
      const reply =
        folderId === null
          ? notebook.patchRoot(sortMode)
          : notebook.patchFolder(folderId, { sortMode });
      return { data: { folderId, ...reply } };
    },
  },
  {
    name: 'set_folder_keys',
    title: 'Configure a folder’s key counter',
    description:
      'Turn on, update or turn off auto-incrementing sequential keys (e.g. PEN-1, PEN-2, …) for notes created in a folder and its subfolders. Pass prefix (1–10 uppercase letters/digits starting with a letter) to enable, or null to disable. floor sets a minimum next-1 counter floor; inherit controls whether subfolders inherit the counter (default true).',
    inputSchema: object(
      {
        folderId: FOLDER_ID,
        prefix: {
          type: ['string', 'null'],
          description: 'The key prefix (e.g. "PEN"), or null to turn off auto-keys on this folder.',
        },
        floor: {
          type: 'integer',
          minimum: 0,
          description:
            'Minimum highest-issued number floor; next key starts above max(existing, floor).',
        },
        inherit: {
          type: 'boolean',
          description: 'Whether subfolders inherit this counter (default true).',
        },
      },
      ['folderId', 'prefix'],
    ),
    write: true,
    annotations: { ...WRITE, idempotentHint: true, title: 'Configure a folder’s key counter' },
    route: { folder: 'folderId' },
    handler: (notebook, args) => {
      let folderId = args['folderId'] as string | undefined;
      if (!folderId && typeof args['path'] === 'string') {
        folderId = notebook.listFolder({ path: args['path'] }, 0).folder?.id;
      }
      if (!folderId) {
        throw new LocalError(400, 'invalid_request', 'Pass folderId or path naming a folder');
      }
      return {
        data: notebook.setFolderKeys(folderId, {
          prefix: (args['prefix'] as string | null | undefined) ?? null,
          ...(typeof args['floor'] === 'number' ? { floor: args['floor'] } : {}),
          ...(typeof args['inherit'] === 'boolean' ? { inherit: args['inherit'] } : {}),
        }),
      };
    },
  },
  {
    name: 'migrate_folder_keys',
    title: 'Migrate legacy title keys in a folder',
    description:
      'Scan a folder (and its subfolders) for notes whose titles start with "<PREFIX>-<n>: <title>" or "<PREFIX>-<n> <title>" (e.g. "PEN-342: Fix login"). By default (apply: false) previews the changes without writing; with apply: true, sets each note’s key field, trims the prefix from its title, and configures the folder’s key counter.',
    inputSchema: object(
      {
        folderId: FOLDER_ID,
        prefix: {
          type: 'string',
          maxLength: 10,
          description:
            'Key prefix to extract (e.g. "PEN"). If omitted, uses the folder’s configured prefix or infers the single prefix found in titles.',
        },
        apply: {
          type: 'boolean',
          description: 'false (default): dry-run preview; true: apply the migration.',
        },
      },
      ['folderId'],
    ),
    write: true,
    annotations: { ...WRITE, title: 'Migrate legacy title keys in a folder' },
    route: { folder: 'folderId' },
    handler: (notebook, args) => {
      let folderId = args['folderId'] as string | undefined;
      if (!folderId && typeof args['path'] === 'string') {
        folderId = notebook.listFolder({ path: args['path'] }, 0).folder?.id;
      }
      if (!folderId) {
        throw new LocalError(400, 'invalid_request', 'Pass folderId or path naming a folder');
      }
      return {
        data: notebook.migrateFolderKeys(folderId, {
          ...(typeof args['prefix'] === 'string' ? { prefix: args['prefix'] } : {}),
          apply: args['apply'] === true,
        }),
      };
    },
  },
  {
    name: 'delete_folder',
    title: 'Delete a folder',
    description:
      'Delete a folder (id) and its subfolders. No note is deleted: their notes move up to the folder’s parent. ' +
      'The folder goes to Trash, where the user can restore it with its subfolders and notes. Deleting a folder that is already gone changes nothing (deleted: false).',
    inputSchema: object({ id: FOLDER_ID }, ['id']),
    write: true,
    annotations: {
      ...WRITE,
      destructiveHint: true,
      idempotentHint: true,
      title: 'Delete a folder',
    },
    route: { folder: 'id' },
    handler: (notebook, args) => ({ data: notebook.deleteFolder(args['id'] as string) }),
  },
];
