/** The local MCP server's folder tools: create, rename, move, sort, copy and delete. */
import { ulid } from '@penmoss/core/ids';
import type { SortMode } from '@penmoss/core/workspace';
import { TRANSFER_BUNDLE, TRANSFER_REMOVE, TRANSFER_TAKE } from '../router';
import type { TransferBundle, TransferItems } from '../transfer';
import { placedFolder } from '../tools';
import type { Handler } from './shared';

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

export const FOLDERS_HANDLERS: Readonly<Record<string, Handler>> = {
  copy_folder: async (notebook, args) => {
    const id = args['id'] as string;
    const folderId = (args['folderId'] as string | null | undefined) ?? null;
    const copied = await notebook.copyItems({ folders: [id] }, folderId, {
      tags: args['tags'] !== false,
    });
    return { data: transferredFolder(copied, args, id, folderId) };
  },
  [TRANSFER_BUNDLE]: async (notebook, args) => {
    const id = args['id'];
    return {
      data: {
        bundle: await notebook.transferBundle(
          typeof id === 'string' ? { notes: [id] } : { folders: [args['folderId'] as string] },
        ),
      },
    };
  },
  [TRANSFER_TAKE]: async (notebook, args) => {
    const taken = await notebook.takeBundle(
      args['bundle'] as TransferBundle,
      (args['folderId'] as string | null | undefined) ?? null,
      { tags: args['tags'] !== false },
    );
    const named = notebook.refNamer();
    return {
      data: {
        ...taken,
        shortIds: Object.fromEntries(Object.values(taken.notes).map((id) => [id, named(id)])),
      },
    };
  },
  [TRANSFER_REMOVE]: (notebook, args) => ({
    data: notebook.removeTransferred(args['items'] as TransferItems),
  }),
  create_folder: (notebook, args) => {
    const name = (args['name'] as string).trim();
    if (!name) return { error: 'name must not be blank.' };
    if (name.includes('/')) {
      return {
        error:
          'name is one folder’s name, without /: make nested folders one level at a time (pass folderPath).',
      };
    }
    let parentId = (args['folderId'] as string | undefined) ?? null;
    if (args['folderPath'] !== undefined) {
      parentId = notebook.listFolder({ path: args['folderPath'] as string }, 0).folder?.id ?? null;
    }
    const made = notebook.createFolder({ id: ulid(), name, parentId, reuseName: true });
    return { data: { ...made.folder, created: made.status === 201 } };
  },
  rename_folder: (notebook, args) => {
    const name = (args['name'] as string).trim();
    if (!name) return { error: 'name must not be blank.' };
    const expected = args['expectedName'] as string | undefined;
    return {
      data: notebook.patchFolder(args['id'] as string, {
        name,
        ...(expected === undefined ? {} : { expectedName: expected }),
      }),
    };
  },
  move_folder: (notebook, args) => {
    const before = args['before'] as string | undefined;
    const after = args['after'] as string | undefined;
    if (before !== undefined && after !== undefined)
      return { error: 'Pass before or after, not both.' };
    const moving = Object.hasOwn(args, 'folderId');
    if (!moving && before === undefined && after === undefined) {
      return { error: 'Pass folderId to move the folder, or before or after to reorder it.' };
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
  set_folder_sort: (notebook, args) => {
    const sortMode = args['sortMode'] as SortMode;
    const folderId = args['folderId'] as string | null;
    const reply =
      folderId === null
        ? notebook.patchRoot(sortMode)
        : notebook.patchFolder(folderId, { sortMode });
    return { data: { folderId, ...reply } };
  },
  delete_folder: (notebook, args) => ({ data: notebook.deleteFolder(args['id'] as string) }),
  set_folder_keys: (notebook, args) => {
    let folderId = args['folderId'] as string | undefined;
    if (!folderId && typeof args['path'] === 'string') {
      folderId = notebook.listFolder({ path: args['path'] }, 0).folder?.id;
    }
    if (!folderId) return { error: 'Pass folderId or path naming a folder.' };
    return {
      data: notebook.setFolderKeys(folderId, {
        prefix: (args['prefix'] as string | null | undefined) ?? null,
        ...(typeof args['floor'] === 'number' ? { floor: args['floor'] } : {}),
        ...(typeof args['inherit'] === 'boolean' ? { inherit: args['inherit'] } : {}),
      }),
    };
  },
  migrate_folder_keys: (notebook, args) => {
    let folderId = args['folderId'] as string | undefined;
    if (!folderId && typeof args['path'] === 'string') {
      folderId = notebook.listFolder({ path: args['path'] }, 0).folder?.id;
    }
    if (!folderId) return { error: 'Pass folderId or path naming a folder.' };
    return {
      data: notebook.migrateFolderKeys(folderId, {
        ...(typeof args['prefix'] === 'string' ? { prefix: args['prefix'] } : {}),
        apply: args['apply'] === true,
      }),
    };
  },
};
