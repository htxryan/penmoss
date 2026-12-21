/**
 * History & Agent Activity RPC handlers (8 ops) for Android's engine page (PEN-413).
 */
import {
  commitOf,
  done,
  noteIdOf,
  ownerRefusal,
  refusal,
  versionOf,
  type NotebookAnswer,
  type OpHandler,
  type RpcContext,
} from '../context';

export type HistoryOp =
  | 'history'
  | 'versionSummaries'
  | 'versionDetail'
  | 'restoreVersion'
  | 'revertVersion'
  | 'saveVersion'
  | 'agentActivity'
  | 'undoAgentActivity';

export function createHistoryHandlers(ctx: RpcContext): Record<HistoryOp, OpHandler> {
  const restoreOrRevert = async (
    id: string,
    version: number,
    revert: boolean,
    commit: string | undefined,
  ): Promise<NotebookAnswer> => {
    try {
      await ctx.hooks.confirmRestore(id, version, revert);
    } catch (error) {
      return ownerRefusal(error);
    }
    const restored = revert
      ? await ctx.notebook.revertVersion(id, version, commit)
      : await ctx.notebook.restoreVersion(id, version, commit);
    await ctx.engine.exclusive(() => ctx.hooks.changed());
    return done(restored);
  };

  return {
    history: async (args) =>
      done(
        await ctx.notebook.versions(
          ctx.notebook.noteIdOf(noteIdOf(args)),
          undefined,
          args['summaries'] !== false,
        ),
      ),

    versionSummaries: async (args) => {
      const commits = args['commits'];
      if (
        !Array.isArray(commits) ||
        commits.length > 1000 ||
        !commits.every((commit) => typeof commit === 'string' && /^[0-9a-f]{40}$/.test(commit))
      ) {
        return refusal('invalid_request', 'commits must be up to 1000 commit ids');
      }
      const id = ctx.notebook.noteIdOf(noteIdOf(args));
      return done({ summaries: await ctx.notebook.versionSummaries(id, commits as string[]) });
    },

    versionDetail: async (args) =>
      done(
        await ctx.notebook.versionDetail(
          ctx.notebook.noteIdOf(noteIdOf(args)),
          versionOf(args),
          commitOf(args),
        ),
      ),

    restoreVersion: (args) =>
      restoreOrRevert(noteIdOf(args), versionOf(args), false, commitOf(args)),

    revertVersion: (args) => restoreOrRevert(noteIdOf(args), versionOf(args), true, commitOf(args)),

    saveVersion: async (args) => {
      const saved = await ctx.notebook.saveVersion(ctx.notebook.noteIdOf(noteIdOf(args)));
      if (!saved.version) return refusal('not_found', 'Nothing committed yet');
      return done(saved.version);
    },

    agentActivity: async () => done(await ctx.notebook.agentActivity()),

    undoAgentActivity: async (args) => {
      const id = args['id'];
      if (typeof id !== 'number' || !Number.isSafeInteger(id) || id < 1) {
        return refusal('invalid_request', 'Invalid activity id');
      }
      return done(await ctx.write(() => ctx.notebook.undoAgentActivity(id)));
    },
  };
}
