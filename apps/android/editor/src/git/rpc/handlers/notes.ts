/**
 * Note lifecycle & navigation RPC handlers (14 ops) for Android's engine page (PEN-413),
 * delegating every operation through `LocalNotebook`.
 */
import { isPurged } from '@penmoss/git-notebook';
import {
  FOLDER_ID,
  NOTE_ID,
  done,
  folderIdOf,
  noteIdOf,
  ownerRefusal,
  refusal,
  textOf,
  type OpHandler,
  type RpcContext,
} from '../context';

export type NotesOp =
  | 'moveNote'
  | 'duplicateNote'
  | 'mergeNotes'
  | 'randomNote'
  | 'setNoteKey'
  | 'backlinks'
  | 'templates'
  | 'templateContent'
  | 'trash'
  | 'folderTrash'
  | 'trashNote'
  | 'restoreNote'
  | 'restoreFolder'
  | 'purgeNote';

export function createNoteHandlers(ctx: RpcContext): Record<NotesOp, OpHandler> {
  return {
    moveNote: async (args) => {
      const id = noteIdOf(args);
      const target = args['folderId'] ?? null;
      if (target !== null && (typeof target !== 'string' || !FOLDER_ID.test(target))) {
        return refusal('invalid_request', 'folderId must be a folder id or null');
      }
      const place = (
        typeof args['place'] === 'object' && args['place'] !== null ? args['place'] : undefined
      ) as { before?: string; after?: string } | undefined;
      return done(
        await ctx.write(() =>
          ctx.notebook.moveNote(id, {
            folderId: target,
            ...('fromFolderId' in args
              ? { fromFolderId: (args['fromFolderId'] as string | null) ?? null }
              : {}),
            ...(place ? { place } : {}),
            fallback: true,
          }),
        ),
      );
    },

    duplicateNote: async (args) =>
      done(await ctx.write(() => ctx.notebook.duplicateNote(noteIdOf(args)))),

    mergeNotes: async (args) => {
      const from = noteIdOf(args);
      const into = noteIdOf({ id: args['into'] });
      const place = args['place'] === 'start' ? 'start' : 'end';
      return done(await ctx.write(() => ctx.notebook.mergeNotes(from, into, place)));
    },

    randomNote: (args) => {
      const folderId = textOf(args['folderId']);
      const tag = textOf(args['tag']);
      const except = textOf(args['except']);
      return done({
        id: ctx.notebook.randomNote({
          folderId: folderId || null,
          tag: tag || null,
          except: except || null,
        }),
      });
    },

    setNoteKey: async (args) => {
      const id = args['id'];
      if (typeof id !== 'string' || !NOTE_ID.test(id)) {
        return refusal('invalid_request', 'id must be a note id');
      }
      const reassign = args['reassign'] === true;
      const key = args['key'];
      if (!reassign && key !== null && typeof key !== 'string') {
        return refusal('invalid_request', 'pass key (string or null) or reassign: true');
      }
      return done(
        await ctx.write(() =>
          ctx.notebook.setNoteKey(id, {
            ...(reassign ? { reassign: true } : { key: key as string | null }),
          }),
        ),
      );
    },

    backlinks: (args) => done(ctx.notebook.backlinks(noteIdOf(args))),

    templates: () => {
      const listed = ctx.notebook.templates();
      return done({
        folderId: listed.folderId,
        templates: listed.templates.map((template) => ({
          ...template,
          properties: ctx.notebook.templateContent(template.id).properties,
        })),
      });
    },

    templateContent: (args) => done(ctx.notebook.templateContent(noteIdOf(args))),

    trash: () => done({ notes: ctx.notebook.listTrash() }),

    folderTrash: () => done({ folders: ctx.notebook.folderTrash() }),

    trashNote: async (args) => {
      const id = noteIdOf(args);
      return done(
        await ctx.write(() => {
          const trashed = ctx.notebook.trash(id);
          return {
            folderId: trashed.folderId,
            deletedAt: Date.parse(trashed.deletedAt),
            seq: ctx.getState().clock + 1,
          };
        }),
      );
    },

    restoreNote: async (args) => {
      const id = noteIdOf(args);
      const hasFolder = 'folderId' in args;
      const into = hasFolder
        ? typeof args['folderId'] === 'string' || args['folderId'] === null
          ? args['folderId']
          : null
        : undefined;
      return done(
        await ctx.write(() => {
          const restored = ctx.notebook.restore(id, into);
          return {
            folderId: restored.folderId,
            restored: restored.restored,
            seq: ctx.getState().clock + 1,
          };
        }),
      );
    },

    restoreFolder: async (args) =>
      done(await ctx.write(() => ctx.notebook.restoreFolder(folderIdOf(args)))),

    purgeNote: async (args) => {
      const id = noteIdOf(args);
      if (isPurged(ctx.workspace, id)) return done(null);
      if (!ctx.ops.note(id)) return refusal('note_not_found', 'No such note');
      try {
        await ctx.hooks.confirmPurge(id);
      } catch (error) {
        return ownerRefusal(error);
      }
      await ctx.write(() => ctx.notebook.purge(id));
      return done(null);
    },
  };
}
