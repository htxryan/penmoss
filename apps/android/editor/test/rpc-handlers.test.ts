/**
 * Direct unit coverage of the Android engine-page RPC dispatcher and domain handlers
 * (`folders`, `notes`, `workspace`, and `context` validators; PEN-413, PEN-417).
 */
import { TEMPLATE_FOLDER_SETTING } from '@penmoss/core/templates';
import {
  GitNotebookEngine,
  MemoryRemote,
  MemorySecrets,
  MemoryStorage,
  MemoryTransport,
  NotebookOps,
} from '@penmoss/git-notebook';
import { LocalNotebook } from '@penmoss/git-notebook/local';
import { recordAgentSession, sessionKey } from '@penmoss/model/agent-sessions';
import { readIdentity } from '@penmoss/model/note';
import { describe, expect, it } from 'vitest';
import {
  aiValueOf,
  commitOf,
  emptyState,
  folderIdOf,
  noteIdOf,
  ownerRefusal,
  sortModeOf,
  targetOf,
  transferItems,
  versionOf,
  type RpcState,
} from '../src/git/rpc/context';
import { NotebookRpc } from '../src/git/rpc/dispatch';

const NOTEBOOK_ID = '01JBNOTEBOOK00000000000001'.replace(/[ILOU]/g, '9');
const FOLDER_A = '01JBF0000000000000000000A1';
const FOLDER_B = '01JBF0000000000000000000B2';
const FOLDER_C = '01JBF0000000000000000000C3';
const MISSING_FOLDER = '01JBF0000000000000000000Z9';

async function makeHarness(confirmPurge?: (noteId: string) => Promise<void>) {
  const remote = new MemoryRemote();
  let tick = Date.UTC(2026, 11, 21, 12, 0, 0);
  const now = () => (tick += 1000);
  const transport = new MemoryTransport({
    remote,
    branch: 'main',
    root: '',
    author: { name: 'Ryan', email: 'ryan@example.invalid' },
    clock: now,
  });
  const engine = await GitNotebookEngine.open({
    transport,
    storage: new MemoryStorage(),
    secrets: new MemorySecrets(),
    writer: { kind: 'device', label: 'Pixel 10 Pro' },
    create: { id: NOTEBOOK_ID, name: 'Test' },
  });
  const ops = new NotebookOps(engine, now);
  const notebook = new LocalNotebook(ops, now, () => Promise.resolve());
  let persisted: RpcState = emptyState('git-test-epoch');
  let changes = 0;
  const rpc = new NotebookRpc(
    engine,
    ops,
    notebook,
    {
      changed: () => {
        changes += 1;
        return Promise.resolve();
      },
      confirmPurge: confirmPurge ?? (() => Promise.resolve()),
      confirmRestore: () => Promise.resolve(),
      label: 'Pixel 10 Pro',
      now,
      synced: () => true,
    },
    persisted,
    (next) => {
      persisted = next;
      return Promise.resolve();
    },
  );
  const call = (op: string, args: Record<string, unknown> = {}) =>
    rpc.call({ op, args, bytes: null });
  return { engine, ops, notebook, rpc, call, getChanges: () => changes };
}

describe('Android RPC handlers: folders, notes, workspace, and validators', () => {
  it('validates context helpers and refuses unknown ops', async () => {
    const { call } = await makeHarness();
    expect(await call('noSuchOp')).toMatchObject({ ok: false, code: 'not_found' });

    expect(sortModeOf('manual')).toBe('manual');
    expect(sortModeOf('alpha')).toBe('alpha');
    expect(sortModeOf('modified')).toBe('modified');
    expect(() => sortModeOf('bogus')).toThrow();

    expect(() => noteIdOf({ id: 'bad id with spaces' })).toThrow();
    expect(() => folderIdOf({ id: 'not-a-ulid' })).toThrow();
    expect(folderIdOf({ folderId: FOLDER_A })).toBe(FOLDER_A);

    expect(commitOf({})).toBeUndefined();
    expect(commitOf({ commit: '' })).toBeUndefined();
    expect(commitOf({ commit: 'a'.repeat(40) })).toBe('a'.repeat(40));
    expect(() => commitOf({ commit: 'short' })).toThrow();

    expect(versionOf({ version: 3 })).toBe(3);
    expect(() => versionOf({ version: 0 })).toThrow();

    expect(aiValueOf('inherit')).toBe('inherit');
    expect(aiValueOf('on')).toBe('on');
    expect(aiValueOf('off')).toBe('off');
    expect(aiValueOf('other')).toBeNull();

    expect(targetOf(null)).toBeNull();
    expect(targetOf({ writer: 'w', session: 's' })).toBeNull();
    expect(targetOf({ writer: 'w', session: 's', label: 'Claude' })).toEqual({
      writer: 'w',
      session: 's',
      label: 'Claude',
    });

    expect(ownerRefusal(null)).toMatchObject({ ok: false, code: 'not_confirmed' });
    expect(ownerRefusal({ code: 'locked', message: 'Biometric locked' })).toMatchObject({
      ok: false,
      code: 'locked',
      message: 'Biometric locked',
    });

    expect(() => transferItems({})).toThrow();
    expect(() => transferItems({ notes: ['bad id'] })).toThrow();
    expect(transferItems({ notes: ['01JBNOTE000000000000000001'], folders: [FOLDER_A] })).toEqual({
      notes: ['01JBNOTE000000000000000001'],
      folders: [FOLDER_A],
    });
  });

  it('exercises folder CRUD, merge, sorting, and key settings/migration', async () => {
    const { call, notebook } = await makeHarness();

    expect(await call('createFolder', { id: FOLDER_A, name: 'Work', parentId: 123 })).toMatchObject(
      {
        ok: false,
        code: 'invalid_request',
      },
    );
    expect(await call('createFolder', { id: FOLDER_A, name: 'Work' })).toMatchObject({
      ok: true,
      value: { id: FOLDER_A, name: 'Work' },
    });
    expect(
      await call('createFolder', { id: FOLDER_B, name: 'Archive', parentId: null }),
    ).toMatchObject({
      ok: true,
      value: { id: FOLDER_B, name: 'Archive' },
    });
    expect(
      await call('createFolder', { id: FOLDER_C, name: 'Sub', parentId: FOLDER_A }),
    ).toMatchObject({
      ok: true,
    });

    // Patch with expected name/parent, sort mode, and place; also test missing parent -> parent_not_found
    expect(
      await call('patchFolder', {
        id: FOLDER_C,
        name: 'Projects',
        parentId: FOLDER_B,
        from: { name: 'Sub', parentId: FOLDER_A },
        sortMode: 'alpha',
      }),
    ).toMatchObject({ ok: true });
    expect(await call('patchFolder', { id: FOLDER_C, parentId: MISSING_FOLDER })).toMatchObject({
      ok: false,
      code: 'parent_not_found',
    });

    expect(await call('setRootSortMode', { sortMode: 'modified' })).toMatchObject({ ok: true });

    // Folder keys & migration validation and execution
    expect(await call('setFolderKeys', { id: 'bad', prefix: 'WRK' })).toMatchObject({
      ok: false,
      code: 'invalid_request',
    });
    expect(await call('setFolderKeys', { id: FOLDER_A, prefix: 99 })).toMatchObject({
      ok: false,
      code: 'invalid_request',
    });
    expect(
      await call('setFolderKeys', { id: FOLDER_A, prefix: 'WRK', floor: 10, inherit: true }),
    ).toMatchObject({ ok: true });
    notebook.create({ title: 'WRK-12 Plan', markdown: 'Body', folderId: FOLDER_A });
    expect(await call('migrateFolderKeys', { id: 'bad' })).toMatchObject({
      ok: false,
      code: 'invalid_request',
    });
    expect(
      await call('migrateFolderKeys', { id: FOLDER_A, prefix: 'WRK', apply: false }),
    ).toMatchObject({ ok: true });
    expect(
      await call('migrateFolderKeys', { id: FOLDER_A, prefix: 'WRK', apply: true }),
    ).toMatchObject({ ok: true });

    // Merge and delete folders
    expect(await call('mergeFolder', { id: FOLDER_C, into: FOLDER_A })).toMatchObject({ ok: true });
    expect(await call('deleteFolder', { id: FOLDER_B, trashNotes: [] })).toMatchObject({
      ok: true,
    });
    expect(await call('folderTrash')).toMatchObject({ ok: true });
    expect(await call('restoreFolder', { id: FOLDER_B })).toMatchObject({ ok: true });
  });

  it('exercises note lifecycle, keys, templates, backlinks, trash, and purge confirmation', async () => {
    let allowPurge = false;
    const { call, notebook } = await makeHarness(() =>
      allowPurge
        ? Promise.resolve()
        : Promise.reject(Object.assign(new Error('Cancelled by user'), { code: 'not_confirmed' })),
    );

    await call('createFolder', { id: FOLDER_A, name: 'Inbox' });
    await call('createFolder', { id: FOLDER_B, name: 'Templates' });
    expect(
      await call('putSettings', {
        set: { [TEMPLATE_FOLDER_SETTING]: FOLDER_B },
        base: { [TEMPLATE_FOLDER_SETTING]: null },
      }),
    ).toMatchObject({ ok: true });

    const first = notebook.create({
      title: 'Alpha',
      markdown: 'See [[Beta]]\n\n- [ ] Buy milk',
      folderId: FOLDER_A,
      tags: ['work'],
    }).reply;
    const second = notebook.create({
      title: 'Beta',
      markdown: 'Second note body',
      folderId: FOLDER_A,
    }).reply;
    const tpl = notebook.create({
      title: 'Meeting',
      markdown: '## Agenda\n',
      folderId: FOLDER_B,
    }).reply;

    // Move validation & execution
    expect(await call('moveNote', { id: first.id, folderId: 'bad' })).toMatchObject({
      ok: false,
      code: 'invalid_request',
    });
    expect(
      await call('moveNote', {
        id: first.id,
        folderId: null,
        fromFolderId: FOLDER_A,
      }),
    ).toMatchObject({ ok: true });

    // Duplicate & merge (start and end)
    const dup = await call('duplicateNote', { id: second.id });
    expect(dup).toMatchObject({ ok: true });
    const dupId = (dup as { ok: true; value: { id: string } }).value.id;
    expect(await call('mergeNotes', { id: dupId, into: second.id, place: 'start' })).toMatchObject({
      ok: true,
    });

    // Random note, backlinks, templates
    expect(await call('randomNote', { folderId: FOLDER_A, except: first.id })).toMatchObject({
      ok: true,
    });
    expect(await call('backlinks', { id: second.id })).toMatchObject({ ok: true });
    expect(await call('templates')).toMatchObject({ ok: true });
    expect(await call('templateContent', { id: tpl.id })).toMatchObject({ ok: true });

    // setNoteKey validation & assignment
    await call('setFolderKeys', { id: FOLDER_A, prefix: 'PEN' });
    expect(await call('setNoteKey', { id: 'bad id' })).toMatchObject({
      ok: false,
      code: 'invalid_request',
    });
    expect(await call('setNoteKey', { id: second.id, key: 42 })).toMatchObject({
      ok: false,
      code: 'invalid_request',
    });
    expect(await call('setNoteKey', { id: second.id, key: 'PEN-9' })).toMatchObject({ ok: true });
    expect(await call('setNoteKey', { id: second.id, reassign: true })).toMatchObject({ ok: true });

    // Trash, restore (with and without explicit folderId), and purge owner check
    expect(await call('trashNote', { id: first.id })).toMatchObject({ ok: true });
    expect(await call('trash')).toMatchObject({ ok: true });
    expect(await call('restoreNote', { id: first.id, folderId: FOLDER_A })).toMatchObject({
      ok: true,
    });
    expect(await call('trashNote', { id: first.id })).toMatchObject({ ok: true });
    expect(await call('restoreNote', { id: first.id })).toMatchObject({ ok: true });

    expect(await call('purgeNote', { id: '01JBNOTE000000000000000099' })).toMatchObject({
      ok: false,
      code: 'note_not_found',
    });
    expect(await call('purgeNote', { id: first.id })).toMatchObject({
      ok: false,
      code: 'not_confirmed',
    });
    allowPurge = true;
    expect(await call('purgeNote', { id: first.id })).toMatchObject({ ok: true, value: null });
    // Already purged returns ok: true immediately without re-prompting.
    allowPurge = false;
    expect(await call('purgeNote', { id: first.id })).toMatchObject({ ok: true, value: null });
  });

  it('exercises workspace search, graph, tasks, transfer, device settings, and agent sessions', async () => {
    const { call, engine, notebook } = await makeHarness();
    await call('createFolder', { id: FOLDER_A, name: 'Notes' });
    const note = notebook.create({
      title: 'Sprint Plan',
      markdown: '- [ ] Ship T15\n- [x] Merge T12\n\nAlpha keyword #work',
      folderId: FOLDER_A,
      tags: ['work'],
    }).reply;

    expect(
      await call('searchNotes', {
        q: 'Alpha',
        tag: 'work',
        folderId: FOLDER_A,
        after: 0,
        limit: 10,
        matchCase: true,
      }),
    ).toMatchObject({ ok: true });
    // Found as it is typed, as on the Mac: a last word half typed, and a word inside another.
    for (const q of ['sprint p', 'sprint pl', 'sprint pla', 'Alp', 'print']) {
      const found = (await call('searchNotes', { q })) as { value: { results: { id: string }[] } };
      expect(
        found.value.results.map((hit) => hit.id),
        q,
      ).toEqual([note.id]);
      expect(await call('graphMatches', { queries: [q] }), q).toMatchObject({
        value: { ids: [[note.id]] },
      });
    }
    expect(await call('graphExtras')).toMatchObject({ ok: true });
    expect(await call('graphMatches', { queries: ['Alpha', '   '] })).toMatchObject({
      ok: true,
      value: { ids: [[note.id], []] },
    });

    expect(await call('listTasks', { status: 'open', query: 'Ship', limit: 5 })).toMatchObject({
      ok: true,
    });
    expect(await call('listTasks', { status: 'completed' })).toMatchObject({ ok: true });
    expect(await call('listTasks', { status: 'all' })).toMatchObject({ ok: true });
    expect(
      await call('toggleTask', { id: note.id, index: 0, checked: true, expectedText: 'Ship T15' }),
    ).toMatchObject({ ok: true });

    // Transfer bundle round-trip and validation
    const bundled = await call('transferBundle', { notes: [note.id] });
    expect(bundled).toMatchObject({ ok: true });
    const bundle = (bundled as { ok: true; value: { bundle: unknown } }).value.bundle;
    expect(await call('transferTake', { bundle, folderId: 'bad' })).toMatchObject({
      ok: false,
      code: 'invalid_request',
    });
    expect(await call('transferTake', { bundle, folderId: FOLDER_A, tags: true })).toMatchObject({
      ok: true,
    });
    // One that moved keeps when it was made; a copy is made now.
    const taken = await call('transferTake', { bundle, folderId: FOLDER_A, moved: true });
    const movedId = (taken as { value: { notes: Record<string, string> } }).value.notes[note.id]!;
    const made = (id: string) => readIdentity(notebook.ops.note(id)!).created;
    expect(made(movedId)).toBe(made(note.id));
    expect(await call('transferRemove', { notes: [note.id] })).toMatchObject({ ok: true });

    // Device settings validation & mutations
    expect(await call('deviceSettings')).toMatchObject({ ok: true });
    expect(await call('changeDeviceSettings', { set: null })).toMatchObject({
      ok: false,
      code: 'invalid_request',
    });
    expect(await call('changeDeviceSettings', { set: {} })).toMatchObject({
      ok: false,
      code: 'invalid_request',
    });
    const tooMany = Object.fromEntries(Array.from({ length: 51 }, (_, i) => [`k${i}`, i]));
    expect(await call('changeDeviceSettings', { set: tooMany })).toMatchObject({
      ok: false,
      code: 'invalid_request',
    });
    expect(await call('changeDeviceSettings', { set: { 'bad key!': 1 } })).toMatchObject({
      ok: false,
      code: 'invalid_request',
    });
    expect(await call('changeDeviceSettings', { set: { 'badge.color': '#336699' } })).toMatchObject(
      { ok: false, code: 'setting_not_allowed' },
    );
    expect(await call('changeDeviceSettings', { set: { 'theme.mode': 'dark' } })).toMatchObject({
      ok: true,
      value: { changed: true },
    });
    // Repeating the same value is a no-op (changed: false).
    expect(await call('changeDeviceSettings', { set: { 'theme.mode': 'dark' } })).toMatchObject({
      ok: true,
      value: { changed: false },
    });
    // Clearing with null removes it.
    expect(await call('changeDeviceSettings', { set: { 'theme.mode': null } })).toMatchObject({
      ok: true,
      value: { changed: true },
    });

    // Agent sessions
    const nowMs = Date.UTC(2026, 11, 21, 12, 0, 0);
    recordAgentSession(engine.replica.workspace, {
      key: await sessionKey('agent-1', 'refactor'),
      writer: 'agent-1',
      label: 'Claude Code',
      name: 'refactor',
      host: 'macbook',
      lastSeen: nowMs,
    });
    expect(await call('agentSessions')).toMatchObject({
      ok: true,
      value: { synced: true },
    });
  });
});
