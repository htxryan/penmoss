/**
 * History MCP tool specs (G6, A831, A858): inspect versions, save, restore and revert.
 */
import { ID, READ, VERSION_ID, WRITE, iso, object, type ToolSpec } from './shared';

/** At most this many changed lines in get_history's version detail. */
const MAX_CHANGES = 200;

export const HISTORY_TOOLS: readonly ToolSpec[] = [
  {
    name: 'get_history',
    title: 'Get note history',
    description:
      'A note’s saved versions, newest first: when, by whom (devices and agents by name) and what changed. ' +
      'With versionId: that version’s markdown and the lines it added (+) and removed (−). The user can restore or revert versions in the app.',
    inputSchema: object(
      {
        id: ID,
        versionId: { type: 'integer', minimum: 1, description: 'A version id from the list.' },
        limit: {
          type: 'integer',
          minimum: 1,
          maximum: 100,
          description: 'At most this many (20).',
        },
      },
      ['id'],
    ),
    write: false,
    annotations: { ...READ, title: 'Get note history' },
    route: { note: true },
    handler: async (notebook, args) => {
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
            ? {
                since: iso(history.unversioned.since),
                authors: labels(history.unversioned.authors),
              }
            : null,
          ...(history.versions.length > limit ? { more: true } : {}),
        },
      };
    },
  },
  {
    name: 'save_version',
    title: 'Save a version',
    description:
      'Save the note as it is now as a version in its History. Versions are also saved automatically (after 5 minutes at rest, every 30 minutes of editing, and after each of your edits); ' +
      'with no change since the latest version, that one is returned (saved: false).',
    inputSchema: object({ id: ID }, ['id']),
    write: true,
    annotations: { ...WRITE, idempotentHint: true, title: 'Save a version' },
    route: { note: true },
    handler: async (notebook, args) => ({
      data: await notebook.saveVersion(args['id'] as string),
    }),
  },
  {
    name: 'restore_version',
    title: 'Restore a version',
    description:
      'Bring back a version’s content (versionId from get_history) as a new change; the versions after it stay in History, so this can be undone too. ' +
      'If the note already matches it, nothing changes (changed: false).',
    inputSchema: object({ id: ID, versionId: VERSION_ID }, ['id', 'versionId']),
    write: true,
    annotations: {
      ...WRITE,
      destructiveHint: true,
      idempotentHint: true,
      title: 'Restore a version',
    },
    route: { note: true },
    handler: async (notebook, args) => ({
      data: await notebook.restoreVersion(args['id'] as string, args['versionId'] as number),
    }),
  },
  {
    name: 'revert_edit',
    title: 'Revert an edit',
    description:
      'Undo what one version changed (versionId from get_history), keeping every later edit: a three-way merge. ' +
      'Parts changed again since are listed in conflicts and left as they are. Reverting again changes nothing (changed: false).',
    inputSchema: object({ id: ID, versionId: VERSION_ID }, ['id', 'versionId']),
    write: true,
    annotations: {
      ...WRITE,
      destructiveHint: true,
      idempotentHint: true,
      title: 'Revert an edit',
    },
    route: { note: true },
    handler: async (notebook, args) => ({
      data: await notebook.revertVersion(args['id'] as string, args['versionId'] as number),
    }),
  },
];
