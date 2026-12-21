/**
 * Folder RPC handlers (`createFolder`, `patchFolder`, `deleteFolder`, `mergeFolder`,
 * `setRootSortMode`, `setFolderKeys`, `migrateFolderKeys`) for Android's engine page (PEN-413).
 */
import {
  FOLDER_ID,
  done,
  folderIdOf,
  refusal,
  sortModeOf,
  textOf,
  type Body,
  type OpHandler,
  type RpcContext,
} from '../context';

export type FoldersOp =
  | 'createFolder'
  | 'patchFolder'
  | 'deleteFolder'
  | 'mergeFolder'
  | 'setRootSortMode'
  | 'setFolderKeys'
  | 'migrateFolderKeys';

export function createFolderHandlers(ctx: RpcContext): Record<FoldersOp, OpHandler> {
  return {
    createFolder: async (args) => {
      const parentId = args['parentId'] ?? null;
      if (parentId !== null && typeof parentId !== 'string') {
        return refusal('invalid_request', 'parentId must be a folder id or null');
      }
      const made = await ctx.write(() =>
        ctx.notebook.createFolder({
          id: textOf(args['id']),
          name: textOf(args['name']),
          parentId,
        }),
      );
      return done(made.folder);
    },

    patchFolder: async (args) => {
      const id = folderIdOf(args);
      const from = (
        typeof args['from'] === 'object' && args['from'] !== null ? args['from'] : {}
      ) as Body;
      const place = (
        typeof args['place'] === 'object' && args['place'] !== null ? args['place'] : undefined
      ) as { before?: string; after?: string } | undefined;
      return done(
        await ctx.write(() =>
          ctx.notebook.patchFolder(id, {
            ...(typeof args['name'] === 'string' ? { name: args['name'] } : {}),
            ...(typeof from['name'] === 'string' ? { expectedName: from['name'] } : {}),
            ...('parentId' in args
              ? { changeParent: true, parentId: (args['parentId'] as string | null) ?? null }
              : {}),
            ...('parentId' in from
              ? {
                  expectParent: true,
                  expectedParentId: (from['parentId'] as string | null) ?? null,
                }
              : {}),
            ...(args['sortMode'] !== undefined ? { sortMode: sortModeOf(args['sortMode']) } : {}),
            ...(place ? { place } : {}),
          }),
        ),
      );
    },

    deleteFolder: async (args) => {
      const id = folderIdOf(args);
      const notes = Array.isArray(args['trashNotes'])
        ? args['trashNotes'].filter((each): each is string => typeof each === 'string')
        : [];
      return done(await ctx.write(() => ctx.notebook.deleteFolder(id, notes)));
    },

    mergeFolder: async (args) => {
      const source = folderIdOf(args);
      const target = textOf(args['into']);
      return done(await ctx.write(() => ctx.notebook.mergeFolder(source, target)));
    },

    setRootSortMode: async (args) =>
      done(await ctx.write(() => ctx.notebook.patchRoot(sortModeOf(args['sortMode'])))),

    setFolderKeys: async (args) => {
      const id = args['id'];
      if (typeof id !== 'string' || !FOLDER_ID.test(id)) {
        return refusal('invalid_request', 'id must be a folder id');
      }
      const prefix = args['prefix'] === undefined ? null : args['prefix'];
      if (prefix !== null && typeof prefix !== 'string') {
        return refusal('invalid_request', 'prefix must be a string or null');
      }
      const floor = typeof args['floor'] === 'number' ? args['floor'] : undefined;
      const inherit = typeof args['inherit'] === 'boolean' ? args['inherit'] : undefined;
      return done(
        await ctx.write(() =>
          ctx.notebook.setFolderKeys(id, {
            prefix,
            ...(floor !== undefined ? { floor } : {}),
            ...(inherit !== undefined ? { inherit } : {}),
          }),
        ),
      );
    },

    migrateFolderKeys: async (args) => {
      const id = args['id'];
      if (typeof id !== 'string' || !FOLDER_ID.test(id)) {
        return refusal('invalid_request', 'id must be a folder id');
      }
      const prefix = typeof args['prefix'] === 'string' ? args['prefix'] : undefined;
      const apply = args['apply'] === true;
      const run = () =>
        ctx.notebook.migrateFolderKeys(id, {
          ...(prefix !== undefined ? { prefix } : {}),
          apply,
        });
      return done(apply ? await ctx.write(run) : run());
    },
  };
}
