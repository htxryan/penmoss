/**
 * AI Descriptions RPC handlers (8 ops) for Android's engine page (PEN-161, A1656, A1677, PEN-413).
 */
import { normaliseTag } from '@penmoss/core/tags';
import { readWorkspace } from '@penmoss/model/workspace';
import {
  aiValueOf,
  done,
  folderIdOf,
  noteIdOf,
  refusal,
  textOf,
  type Body,
  type NotebookAnswer,
  type OpHandler,
  type RpcContext,
} from '../context';

export type AiOp =
  | 'aiSetting'
  | 'setAiSetting'
  | 'aiNote'
  | 'describeNow'
  | 'describeAll'
  | 'describeTag'
  | 'tagsToDescribe'
  | 'describeAllTags';

/** A folder and every folder under it. */
function subtree(
  folders: readonly { readonly id: string; readonly parentId: string | null }[],
  root: string,
): Set<string> {
  const out = new Set([root]);
  let grew = true;
  while (grew) {
    grew = false;
    for (const folder of folders) {
      if (folder.parentId && out.has(folder.parentId) && !out.has(folder.id)) {
        out.add(folder.id);
        grew = true;
      }
    }
  }
  return out;
}

export function createAiHandlers(ctx: RpcContext): Record<AiOp, OpHandler> {
  const handleSetting = async (set: boolean, args: Body): Promise<NotebookAnswer> => {
    const next = set ? aiValueOf(args['value']) : null;
    if (set && !next) return refusal('invalid_request', 'value must be inherit, on or off');
    const folderId = args['folderId'] ?? null;
    const targetFolder = folderId === null ? null : folderIdOf(args);
    if (next) {
      return done(await ctx.write(() => ctx.notebook.setAiSetting(next, targetFolder)));
    }
    return done(ctx.notebook.aiSetting(targetFolder));
  };

  return {
    aiSetting: (args) => handleSetting(false, args),
    setAiSetting: (args) => handleSetting(true, args),

    aiNote: async (args) => {
      const describer = ctx.getDescriber();
      if (!describer) return refusal('unavailable', 'AI Descriptions is not running here');
      const status = await describer.status(noteIdOf(args));
      if (!status) return refusal('note_not_found', 'No such note');
      return done(status);
    },

    describeNow: async (args) => {
      const describer = ctx.getDescriber();
      if (!describer) return refusal('unavailable', 'AI Descriptions is not running here');
      const answer = await describer.describeNow(noteIdOf(args));
      return done(
        answer ?? {
          ok: false,
          code: 'not-sent',
          message: 'Nothing was sent: AI Descriptions is off for this note, or it has no text.',
        },
      );
    },

    describeAll: async (args) => {
      const describer = ctx.getDescriber();
      if (!describer) return refusal('unavailable', 'AI Descriptions is not running here');
      const folderId = typeof args['folderId'] === 'string' ? args['folderId'] : null;
      const snapshot = readWorkspace(ctx.workspace);
      const inside = folderId ? subtree(snapshot.folders, folderId) : null;
      const ids: string[] = [];
      for (const each of snapshot.notes) {
        if (inside && !inside.has(each.folderId ?? '')) continue;
        if (await describer.wants(each.id)) ids.push(each.id);
      }
      // `count` only asks how many would go: the app says so before anything is sent.
      if (args['count'] !== true) void describer.batch(ids);
      return done({ count: ids.length });
    },

    describeTag: async (args) => {
      const tags = ctx.getTagDescriber();
      if (!tags) return refusal('unavailable', 'AI Descriptions is not running here');
      const tag = normaliseTag(textOf(args['tag']));
      if (!tag) return refusal('invalid_request', 'Not a valid tag');
      return done(await tags.describe(tag));
    },

    tagsToDescribe: () => {
      const tags = ctx.getTagDescriber();
      if (!tags) return refusal('unavailable', 'AI Descriptions is not running here');
      return done({ missing: tags.wanted(false).length, all: tags.wanted(true).length });
    },

    describeAllTags: (args) => {
      const tags = ctx.getTagDescriber();
      if (!tags) return refusal('unavailable', 'AI Descriptions is not running here');
      const wanted = tags.wanted(args['replace'] === true);
      void tags.batch(wanted);
      return done({ count: wanted.length });
    },
  };
}
