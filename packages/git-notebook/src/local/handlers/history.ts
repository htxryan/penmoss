/**
 * The local MCP server's history tools (G6, A831, A858), from the git log: a version is a commit
 * that touched the note.
 */
import { type Handler, iso } from './shared';

/** At most this many changed lines in get_history's version detail. */
const MAX_CHANGES = 200;

export const HISTORY_HANDLERS: Readonly<Record<string, Handler>> = {
  get_history: async (notebook, args) => {
    const id = args['id'] as string;
    const versionId = args['versionId'] as number | undefined;
    if (versionId !== undefined) {
      const detail = await notebook.versionDetail(id, versionId);
      const changes = detail.diff
        .filter((op) => op.op !== 'same')
        .map((op) => `${op.op === 'add' ? '+' : '-'} ${op.line}`);
      return {
        data: {
          id,
          versionId: detail.id,
          previousId: detail.previousId,
          markdown: detail.markdown,
          changes: changes.slice(0, MAX_CHANGES),
          ...(changes.length > MAX_CHANGES ? { truncated: true } : {}),
        },
      };
    }
    const limit = (args['limit'] as number | undefined) ?? 20;
    const history = await notebook.versions(id, limit + 1);
    const labels = (authors: ReadonlyArray<{ label: string }>) => authors.map((a) => a.label);
    return {
      data: {
        id,
        versions: history.versions.slice(0, limit).map((version) => ({
          id: version.id,
          createdAt: iso(version.createdAt),
          reason: version.reason,
          summary: version.summary,
          authors: labels(version.authors),
        })),
        unversioned: history.unversioned
          ? { since: iso(history.unversioned.since), authors: labels(history.unversioned.authors) }
          : null,
        ...(history.versions.length > limit ? { more: true } : {}),
      },
    };
  },
  save_version: async (notebook, args) => ({
    data: await notebook.saveVersion(args['id'] as string),
  }),
  restore_version: async (notebook, args) => ({
    data: await notebook.restoreVersion(args['id'] as string, args['versionId'] as number),
  }),
  revert_edit: async (notebook, args) => ({
    data: await notebook.revertVersion(args['id'] as string, args['versionId'] as number),
  }),
};
