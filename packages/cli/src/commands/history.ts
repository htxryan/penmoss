/** history: listing, reading, saving, restoring and reverting note versions. */
import { LocalError, type LocalNotebook } from '@penmoss/git-notebook/local';
import { UsageError } from '../args';
import type { Command } from '../command';
import { ApiError, CliError, EXIT } from '../errors';
import { dim, iso, named, when } from '../format';
import { resolveNote } from '../refs';

const NOTE = 'note';
const NOTE_HELP =
  'A note is its id or its exact title, ignoring the case of A–Z only; a title several notes share is an error listing their ids.';

// --- history ---

interface Author {
  readonly label: string;
  readonly kind: string;
}

export const history: Command = {
  name: 'history',
  onNotebook: 'change',
  summary: 'List a note’s versions, or show one',
  usage: [
    'history <note> [--limit <n>]',
    'history <note> --version <id>',
    'history <note> --save',
    'history <note> --restore <id>',
    'history <note> --revert <id>',
  ],
  description: [
    'Lists the note’s versions, newest first: id, time, authors (devices and agents by name), and what changed. Agents’ versions are marked ✦. A version is a commit that touched the note (A858).',
    `--version shows that version’s lines added (+) and removed (-) since the version before it; with --json also its markdown. ${NOTE_HELP}`,
    '--save makes a version of the note as it is now (each sync that sends a change makes one too). --restore brings back a version’s content as a new change; --revert undoes what one version changed and keeps later edits, listing any part it could not undo. Both can be undone the same way.',
  ],
  flags: [
    { name: 'version', type: 'integer', value: 'id', description: 'Show this version' },
    { name: 'save', type: 'boolean', description: 'Save a version of the note now' },
    { name: 'restore', type: 'integer', value: 'id', description: 'Restore this version' },
    { name: 'revert', type: 'integer', value: 'id', description: 'Undo what this version changed' },
    {
      name: 'limit',
      type: 'integer',
      value: 'n',
      description: 'At most this many versions (default 20)',
    },
  ],
  async run(context) {
    const [ref] = context.args([NOTE]);
    const note = await resolveNote(context, ref!);
    const restoreId = context.number('restore');
    const revertId = context.number('revert');
    const actions = [context.bool('save'), restoreId !== undefined, revertId !== undefined];
    if (actions.filter(Boolean).length + (context.number('version') === undefined ? 0 : 1) > 1) {
      throw new UsageError('give one of --version, --save, --restore and --revert');
    }
    if (context.bool('save')) {
      const version = await context.write(async (notebook) => {
        // The answer is the version itself: the one just saved, or the latest.
        const done = await notebook.saveVersion(note.id);
        if (!done.version) throw new LocalError(404, 'not_found', 'Nothing committed yet');
        return done.version;
      });
      context.emit(
        { id: note.id, version },
        () => `Saved version ${version.id} of ${named(note.title, note.id)}.`,
      );
      return;
    }
    const changeId = restoreId ?? revertId;
    if (changeId !== undefined) {
      const what = restoreId !== undefined ? 'restore' : 'revert';
      let reply: { changed: boolean; conflicts?: Array<{ part: string }> };
      try {
        reply = await context.write(async (notebook) => {
          if (what === 'restore') {
            const { changed } = await notebook.restoreVersion(note.id, changeId);
            return { version: null, changed };
          }
          const { changed, conflicts } = await notebook.revertVersion(note.id, changeId);
          return { version: null, changed, conflicts };
        });
      } catch (error) {
        if (error instanceof ApiError && error.status === 404) {
          throw new CliError(
            EXIT.NOT_FOUND,
            `No version ${changeId} of ${named(note.title, note.id)}.`,
            'not_found',
            undefined,
            [`List its versions with: penmoss history ${note.id}`],
          );
        }
        throw error;
      }
      const conflicts = reply.conflicts ?? [];
      context.emit({ id: note.id, versionId: changeId, ...reply }, () => [
        !reply.changed
          ? `${named(note.title, note.id)} already ${what === 'restore' ? 'matches' : 'lacks the changes of'} version ${changeId}.`
          : what === 'restore'
            ? `Restored version ${changeId} of ${named(note.title, note.id)} as a new change.`
            : `Reverted version ${changeId} of ${named(note.title, note.id)}.`,
        ...(conflicts.length > 0
          ? [
              `${conflicts.length} part${conflicts.length === 1 ? '' : 's'} changed since could not be undone.`,
            ]
          : []),
      ]);
      return;
    }
    const versionId = context.number('version');
    if (versionId !== undefined) {
      let detail: Awaited<ReturnType<LocalNotebook['versionDetail']>>;
      try {
        detail = await context.read((notebook) => notebook.versionDetail(note.id, versionId));
      } catch (error) {
        if (error instanceof ApiError && error.status === 404) {
          throw new CliError(
            EXIT.NOT_FOUND,
            `No version ${versionId} of ${named(note.title, note.id)}.`,
            'not_found',
            undefined,
            [`List its versions with: penmoss history ${note.id}`],
          );
        }
        throw error;
      }
      const changes = detail.diff
        .filter((op) => op.op !== 'same')
        .map((op) => `${op.op === 'add' ? '+' : '-'} ${op.line}`);
      context.emit(
        {
          id: note.id,
          versionId: detail.id,
          previousId: detail.previousId,
          markdown: detail.markdown,
          changes,
        },
        () => [
          `Version ${detail.id} of ${named(note.title, note.id)}${detail.previousId ? `, against version ${detail.previousId}` : ''}:`,
          ...(changes.length > 0 ? changes : ['(no changed lines)']),
        ],
      );
      return;
    }
    const limit = context.number('limit') ?? 20;
    const listed = await context.read((notebook) => notebook.versions(note.id));
    if (listed.versions.length === 0 && !listed.unversioned) {
      throw new CliError(EXIT.NOT_FOUND, `No note with id ${note.id}.`, 'not_found');
    }
    const labels = (authors: readonly Author[]) => authors.map((author) => author.label);
    const versions = listed.versions.slice(0, limit);
    const { color } = context;
    context.emit(
      {
        id: note.id,
        versions: versions.map((version) => ({
          id: version.id,
          createdAt: iso(version.createdAt),
          reason: version.reason,
          summary: version.summary,
          authors: labels(version.authors),
        })),
        unversioned: listed.unversioned
          ? { since: iso(listed.unversioned.since), authors: labels(listed.unversioned.authors) }
          : null,
        ...(listed.versions.length > limit ? { more: true } : {}),
      },
      () => {
        const authorText = (authors: readonly Author[]) =>
          authors
            .map((author) => (author.kind === 'agent' ? `✦ ${author.label}` : author.label))
            .join(', ');
        const lines = [`Versions of ${named(note.title, note.id)}, newest first:`];
        if (listed.unversioned) {
          lines.push(
            `  ${'now'.padStart(6)}  ${dim(`unsaved changes since ${when(listed.unversioned.since)}`, color)}  ${authorText(listed.unversioned.authors)}`,
          );
        }
        for (const version of versions) {
          lines.push(
            `  ${String(version.id).padStart(6)}  ${when(version.createdAt)}  ${authorText(version.authors)}  ${dim(version.summary || version.reason, color)}`,
          );
        }
        if (listed.versions.length > limit)
          lines.push(`  … ${listed.versions.length - limit} older (--limit)`);
        return lines;
      },
    );
  },
};
