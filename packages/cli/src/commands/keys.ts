/**
 * `penmoss keys`: auto-incrementing folder key counters, note keys, conflict inspection, and
 * opt-in migration of legacy `<PREFIX>-<n>: <title>` notes.
 */
import { counted } from '@penmoss/core/words';
import { UsageError } from '../args';
import type { Command, Context } from '../command';
import { dim, iso, when } from '../format';
import { resolveFolder, resolveNote } from '../refs';

const SUBCOMMANDS = ['set', 'note', 'conflicts', 'migrate'] as const;
type Subcommand = (typeof SUBCOMMANDS)[number];

async function requireFolder(context: Context, ref: string): Promise<string> {
  const id = await resolveFolder(context, ref);
  if (id === null) throw new UsageError('the top level cannot hold a key counter: name a folder');
  return id;
}

export const keys: Command = {
  name: 'keys',
  onNotebook: 'change',
  summary: 'Manage auto-incrementing folder keys, note keys and conflicts',
  usage: [
    'keys set <folder> (--prefix <prefix> | --off) [--floor <n>] [--no-inherit]',
    'keys note <note> (<key> | --clear | --reassign)',
    'keys conflicts',
    'keys migrate <folder> [--prefix <prefix>] [--apply]',
  ],
  description: [
    'Configures folder key counters (e.g. PEN-1, PEN-2, …), edits or reassigns an individual note’s key, lists duplicate keys from offline edits, and migrates legacy "<PREFIX>-<n>: <title>" notes into the key field.',
    'Subfolders inherit their ancestor’s counter unless --no-inherit is set. Moving a note keeps its key permanently. Migration defaults to a dry-run preview; pass --apply to commit it.',
  ],
  flags: [
    {
      name: 'prefix',
      type: 'string',
      value: 'prefix',
      description: 'Key prefix (1–10 uppercase letters/digits starting with a letter, e.g. PEN)',
    },
    {
      name: 'off',
      type: 'boolean',
      description: 'With set: turn off the key counter on this folder',
    },
    {
      name: 'floor',
      type: 'integer',
      value: 'n',
      description: 'With set: minimum highest-issued number floor',
    },
    {
      name: 'no-inherit',
      type: 'boolean',
      description: 'With set: do not inherit this counter into subfolders',
    },
    {
      name: 'clear',
      type: 'boolean',
      description: 'With note: remove the note’s key',
    },
    {
      name: 'reassign',
      type: 'boolean',
      description: 'With note: assign the next unused key from the folder/prefix counter',
    },
    {
      name: 'apply',
      type: 'boolean',
      description: 'With migrate: apply the migration (default is a dry-run preview)',
    },
  ],
  examples: [
    'penmoss keys set Penmoss/Plan --prefix PEN',
    'penmoss keys note 01JB8Y0V5TQ0QW8KZ9C7N3F2XA --reassign',
    'penmoss keys conflicts',
    'penmoss keys migrate Penmoss/Plan --prefix PEN --apply',
  ],
  async run(context) {
    const [sub, ...rest] = context.positionals;
    if (!sub || !(SUBCOMMANDS as readonly string[]).includes(sub)) {
      throw new UsageError(`expected one of: ${SUBCOMMANDS.join(', ')}`);
    }
    const mode = sub as Subcommand;
    if (mode === 'set') {
      const [folderRef, extra] = rest;
      if (!folderRef) throw new UsageError('missing folder');
      if (extra !== undefined) throw new UsageError(`unexpected argument “${extra}”`);
      const off = context.bool('off');
      const prefix = context.string('prefix');
      if (off && prefix !== undefined) throw new UsageError('use either --prefix or --off');
      if (!off && prefix === undefined) throw new UsageError('pass --prefix <prefix> or --off');
      const floor = context.number('floor');
      const inherit = context.bool('no-inherit') ? false : undefined;
      const folderId = await requireFolder(context, folderRef);
      const reply = await context.write((notebook) =>
        notebook.setFolderKeys(folderId, {
          prefix: off ? null : prefix!,
          ...(floor !== undefined ? { floor } : {}),
          ...(inherit !== undefined ? { inherit } : {}),
        }),
      );
      context.emit(reply, () =>
        reply.keyPrefix
          ? `Configured ${folderRef} with prefix ${reply.keyPrefix}${reply.keyFloor ? ` (floor ${reply.keyFloor})` : ''}${reply.keyInherit === false ? ' (no subfolder inheritance)' : ''}.`
          : `Turned off auto-keys on ${folderRef}.`,
      );
      return;
    }
    if (mode === 'note') {
      const [noteRef, keyArg, extra] = rest;
      if (!noteRef) throw new UsageError('missing note');
      if (extra !== undefined) throw new UsageError(`unexpected argument “${extra}”`);
      const clear = context.bool('clear');
      const reassign = context.bool('reassign');
      const choices = [keyArg !== undefined, clear, reassign].filter(Boolean).length;
      if (choices !== 1) {
        throw new UsageError('pass either <key>, --clear or --reassign');
      }
      const note = await resolveNote(context, noteRef);
      const reply = await context.write((notebook) =>
        notebook.setNoteKey(note.id, {
          ...(clear ? { key: null } : keyArg !== undefined ? { key: keyArg } : {}),
          ...(reassign ? { reassign: true } : {}),
        }),
      );
      context.emit(reply, () =>
        reply.key ? `Set key of ${note.id} to ${reply.key}.` : `Cleared key of ${note.id}.`,
      );
      return;
    }
    if (mode === 'conflicts') {
      if (rest.length > 0) throw new UsageError(`unexpected argument “${rest[0]}”`);
      const conflicts = await context.read((notebook) => notebook.keyConflicts());
      const { color } = context;
      context.emit(
        {
          conflicts: conflicts.map((conflict) => ({
            key: conflict.key,
            notes: conflict.notes.map((note) => ({
              id: note.id,
              title: note.title,
              folderId: note.folderId,
              updatedAt: iso(note.updatedAt),
            })),
          })),
        },
        () => {
          if (conflicts.length === 0) return 'No key conflicts.';
          return conflicts.flatMap((conflict) => [
            `${conflict.key} (${conflict.notes.length} notes):`,
            ...conflict.notes.map(
              (note) =>
                `  ${note.id}  ${note.title || '(untitled)'}  ${dim(when(note.updatedAt), color)}`,
            ),
          ]);
        },
      );
      return;
    }
    // migrate
    const [folderRef, extra] = rest;
    if (!folderRef) throw new UsageError('missing folder');
    if (extra !== undefined) throw new UsageError(`unexpected argument “${extra}”`);
    const folderId = await requireFolder(context, folderRef);
    const prefix = context.string('prefix');
    const apply = context.bool('apply');
    const result = await (apply
      ? context.write((notebook) =>
          notebook.migrateFolderKeys(folderId, {
            ...(prefix !== undefined ? { prefix } : {}),
            apply: true,
          }),
        )
      : context.read((notebook) =>
          notebook.migrateFolderKeys(folderId, {
            ...(prefix !== undefined ? { prefix } : {}),
            apply: false,
          }),
        ));
    context.emit(result, () => {
      if (result.items.length === 0) {
        return `No legacy keyed titles found in ${folderRef}.`;
      }
      const verb = result.applied ? 'Migrated' : 'Would migrate';
      return [
        `${verb} ${counted(result.items.length, 'note')} (prefix ${result.prefix ?? '—'}, floor ${result.floor}):`,
        ...result.items.map((item) => `  ${item.key}  ${item.oldTitle}  →  ${item.newTitle}`),
        ...(result.applied ? [] : ['Pass --apply to write these changes.']),
      ];
    });
  },
};
