import { ulid } from '@penmoss/core/ids';
import { describe, expect, it } from 'vitest';
import type { Io } from '../src/io';
import { keys } from '../src/commands/keys';
import { run } from '../src/main';
import { memoryNotebook, memoryNotebooks, type MemoryNotebook } from './support/memory-notebooks';

async function penmoss(nb: MemoryNotebook, argv: string[]) {
  let stdout = '';
  let stderr = '';
  const backing = memoryNotebooks([nb]);
  const io: Io = {
    env: {},
    stdin: { isTTY: false, read: () => Promise.resolve('') },
    stdout: { isTTY: false, write: (text) => void (stdout += text) },
    stderr: { write: (text) => void (stderr += text) },
    openUrl: () => Promise.resolve(true),
    notebooks: backing.notebooks,
  };
  const code = await run(argv, io);
  return { code, stdout, stderr, opened: backing.opened };
}

describe('penmoss keys', () => {
  it('configures folder key counters, validates arguments, and refuses the top level', async () => {
    const nb = await memoryNotebook('notes');
    const created = nb.notebook.createFolder({ id: ulid(), name: 'Plan', parentId: null });
    expect(created.folder.name).toBe('Plan');

    // Configure counter with prefix, floor, and --no-inherit.
    const set = await penmoss(nb, [
      'keys',
      'set',
      'Plan',
      '--prefix',
      'PEN',
      '--floor',
      '10',
      '--no-inherit',
      '--json',
    ]);
    expect(set.code, set.stderr).toBe(0);
    expect(set.opened[0]?.syncs).toBe(2); // write syncs before and after
    expect(JSON.parse(set.stdout)).toMatchObject({
      name: 'Plan',
      keyPrefix: 'PEN',
      keyFloor: 10,
      keyInherit: false,
    });

    // Human output for --off.
    const off = await penmoss(nb, ['keys', 'set', 'Plan', '--off']);
    expect(off.code, off.stderr).toBe(0);
    expect(off.stdout).toContain('Turned off auto-keys on Plan.');

    // Usage validation & top-level refusal.
    expect((await penmoss(nb, ['keys', 'set', '/', '--prefix', 'PEN'])).code).toBe(2);
    expect((await penmoss(nb, ['keys', 'set', 'Plan'])).code).toBe(2);
    expect((await penmoss(nb, ['keys', 'set', 'Plan', '--prefix', 'PEN', '--off'])).code).toBe(2);
    expect((await penmoss(nb, ['keys'])).code).toBe(2);
    expect((await penmoss(nb, ['keys', 'nope'])).code).toBe(2);
  });

  it('sets, reassigns, clears note keys and reports conflicts', async () => {
    const nb = await memoryNotebook('notes');
    const folder = nb.notebook.createFolder({ id: ulid(), name: 'Plan', parentId: null });
    nb.notebook.setFolderKeys(folder.folder.id, { prefix: 'PEN', floor: 5 });
    const first = nb.notebook.create({
      title: 'Alpha',
      markdown: 'body',
      folderId: folder.folder.id,
    });
    const second = nb.notebook.create({
      title: 'Beta',
      markdown: 'body',
      folderId: folder.folder.id,
    });
    expect(first.reply.key).toBe('PEN-6');
    expect(second.reply.key).toBe('PEN-7');

    // No conflicts initially; read-only subcommand syncs once.
    const empty = await penmoss(nb, ['keys', 'conflicts']);
    expect(empty.code, empty.stderr).toBe(0);
    expect(empty.opened[0]?.syncs).toBe(1);
    expect(empty.stdout).toContain('No key conflicts.');

    // Explicitly set second note to duplicate PEN-6.
    const dup = await penmoss(nb, ['keys', 'note', second.reply.id, 'PEN-6', '--json']);
    expect(dup.code, dup.stderr).toBe(0);
    expect(JSON.parse(dup.stdout)).toMatchObject({ id: second.reply.id, key: 'PEN-6' });

    // Conflicts lists PEN-6 with both notes.
    const found = await penmoss(nb, ['keys', 'conflicts', '--json']);
    expect(found.code, found.stderr).toBe(0);
    const conflictJson = JSON.parse(found.stdout) as {
      conflicts: Array<{ key: string; notes: Array<{ id: string }> }>;
    };
    expect(conflictJson.conflicts).toHaveLength(1);
    expect(conflictJson.conflicts[0]?.key).toBe('PEN-6');
    expect(conflictJson.conflicts[0]?.notes.map((n) => n.id).sort()).toEqual(
      [first.reply.id, second.reply.id].sort(),
    );
    const foundHuman = await penmoss(nb, ['keys', 'conflicts']);
    expect(foundHuman.stdout).toContain('PEN-6 (2 notes):');

    // Reassign resolves conflict to next unused number.
    const reassigned = await penmoss(nb, ['keys', 'note', second.reply.id, '--reassign']);
    expect(reassigned.code, reassigned.stderr).toBe(0);
    expect(reassigned.stdout).toContain(`Set key of ${second.reply.id} to PEN-8.`);

    // Clear removes the key.
    const cleared = await penmoss(nb, ['keys', 'note', second.reply.id, '--clear']);
    expect(cleared.code, cleared.stderr).toBe(0);
    expect(cleared.stdout).toContain(`Cleared key of ${second.reply.id}.`);

    // Validation & refusal hints.
    expect((await penmoss(nb, ['keys', 'note', second.reply.id])).code).toBe(2);
    expect((await penmoss(nb, ['keys', 'note', second.reply.id, 'PEN-9', '--clear'])).code).toBe(2);
    const bad = await penmoss(nb, ['keys', 'note', second.reply.id, 'not-a-key']);
    expect(bad.code).toBe(7);
    expect(bad.stderr).toContain('positive number');
  });

  it('previews and applies legacy title key migration with read vs write sync behaviour', async () => {
    const nb = await memoryNotebook('notes');
    const folder = nb.notebook.createFolder({ id: ulid(), name: 'Tasks', parentId: null });
    const note = nb.notebook.create({
      title: 'ADR-12: Keep interfaces narrow',
      markdown: 'Details.',
      folderId: folder.folder.id,
    });

    // Dry-run migrate is a read (syncs once, does not modify the note).
    expect(keys.changes?.(['migrate', 'Tasks'], {})).toBe(false);
    expect(keys.changes?.(['migrate', 'Tasks'], { apply: true })).toBe(true);
    expect(keys.changes?.(['conflicts'], {})).toBe(false);
    expect(keys.changes?.(['set', 'Tasks'], { prefix: 'ADR' })).toBe(true);
    expect(keys.changes?.(['note', note.reply.id], { clear: true })).toBe(true);

    const preview = await penmoss(nb, ['keys', 'migrate', 'Tasks', '--prefix', 'ADR']);
    expect(preview.code, preview.stderr).toBe(0);
    expect(preview.opened[0]?.syncs).toBe(1);
    expect(preview.stdout).toContain('Would migrate 1 note');
    expect(preview.stdout).toContain('Pass --apply to write these changes.');
    expect(nb.notebook.noteSummary(note.reply.id)?.key).toBeUndefined();

    // --apply writes the key, updates the title, and syncs twice.
    const applied = await penmoss(nb, [
      'keys',
      'migrate',
      'Tasks',
      '--prefix',
      'ADR',
      '--apply',
      '--json',
    ]);
    expect(applied.code, applied.stderr).toBe(0);
    expect(applied.opened[0]?.syncs).toBe(2);
    expect(JSON.parse(applied.stdout)).toMatchObject({
      applied: true,
      prefix: 'ADR',
      floor: 12,
      items: [{ id: note.reply.id, key: 'ADR-12', newTitle: 'Keep interfaces narrow' }],
    });
    expect(nb.notebook.noteSummary(note.reply.id)?.key).toBe('ADR-12');

    // Second run finds nothing left.
    const none = await penmoss(nb, ['keys', 'migrate', 'Tasks', '--prefix', 'ADR']);
    expect(none.code, none.stderr).toBe(0);
    expect(none.stdout).toContain('No legacy keyed titles found in Tasks.');
  });
});
