/**
 * History for git notebooks (T50 G6, #154; A831, A858): versions are the commits that touched a
 * note's logs, with their writer (device or agent); restore is A80's diff-apply and revert A81's
 * three-way merge, as new changes that sync. Over a real engine and the in-memory transport,
 * two devices and an agent; the local MCP's tools give the server's shapes.
 */
import { readBase, setFilters, setView } from '@penmoss/model/base';
import { bodyMarkdown, versionMarkdown } from '@penmoss/model/markdown';
import { readDescription } from '@penmoss/model/note';
import { readProperties } from '@penmoss/model/properties';
import { NOTE_ROOT } from '@penmoss/model/replica';
import * as Y from '@y/y';
import { describe, expect, it, vi } from 'vitest';
import { commitWriter, NotebookHistory } from '../src';
import { LocalMcpServer, LocalNotebook } from '../src/local';
import { testNotebook, type TestClone } from './support/notebooks';

function append(clone: TestClone, noteId: string, text: string): void {
  const doc = clone.engine.replica.note(noteId)!;
  doc.transact(() => {
    const p = new Y.Node('paragraph');
    doc.get(NOTE_ROOT).insert(doc.get(NOTE_ROOT).length, [p]);
    p.insert(0, text);
  });
}

async function threeWriters() {
  const nb = testNotebook();
  const a = await nb.open('Mac', { create: true });
  const id = a.ops.createNote({ title: 'Plan', markdown: 'first line' });
  await a.engine.sync();
  nb.tick();
  const agent = await nb.open('Claude Code', { kind: 'agent' });
  await agent.engine.sync();
  append(agent, id, 'agent line');
  await agent.engine.sync();
  nb.tick();
  await a.engine.sync();
  append(a, id, 'later human line');
  await a.engine.sync();
  const b = await nb.open('Pixel');
  await b.engine.sync();
  return { nb, a, agent, b, id };
}

describe('versions from commits (A831)', () => {
  it('lists the commits that touched a note, newest first, with their writer and time', async () => {
    const { a, id } = await threeWriters();
    const history = new NotebookHistory(a.engine.transport, a.engine.layout);
    const { versions } = await history.history(id);
    expect(versions.map((v) => v.id)).toEqual([3, 2, 1]);
    expect(versions.map((v) => v.authors[0]!.label)).toEqual(['Mac', 'Claude Code', 'Mac']);
    expect(versions.map((v) => v.authors[0]!.kind)).toEqual(['device', 'agent', 'device']);
    expect(versions.map((v) => v.reason)).toEqual(['auto', 'edit', 'auto']);
    expect(versions[1]!.summary).toBe('+1 −0 line');
    expect(versions[0]!.createdAt).toBeGreaterThan(versions[2]!.createdAt);
    const detail = await history.detail(id, 2);
    expect(detail).toMatchObject({ id: 2, previousId: 1 });
    expect(detail!.markdown).toContain('agent line');
    expect(
      detail!.diff.filter((op) => op.op === 'add' && op.line !== '').map((op) => op.line),
    ).toEqual(['agent line']);
    expect(await history.detail(id, 9)).toBeNull();
  });

  it('lists from the log alone, then reads summaries by commit (PEN-292)', async () => {
    const { a, id } = await threeWriters();
    const notebook = new LocalNotebook(a.ops, Date.now);
    const listed = await notebook.versions(id, undefined, false);
    expect(listed.versions.map((v) => [v.id, v.summary])).toEqual([
      [3, ''],
      [2, ''],
      [1, ''],
    ]);
    const [newest, agents] = [listed.versions[0]!.commit, listed.versions[1]!.commit];
    expect(await notebook.versionSummaries(id, [agents, newest, 'f'.repeat(40)])).toEqual({
      [agents]: '+1 −0 line',
      [newest]: '+1 −0 line',
    });
    // The summaries read are the list's from then on.
    expect((await notebook.versions(id, undefined, false)).versions[1]!.summary).toBe('+1 −0 line');
  });

  it('lists only the rows asked for, and names a version by its commit (PEN-298)', async () => {
    const { a, id } = await threeWriters();
    const log = vi.spyOn(a.engine.transport, 'log');
    const notebook = new LocalNotebook(a.ops, Date.now);
    const listed = await notebook.versions(id, 1, false);
    // The newest and the one before it, not 1,000: a shallow clone deepens no further.
    expect(log.mock.calls.map(([options]) => options?.limit)).toEqual([2]);
    expect(listed.versions.map((v) => v.id)).toEqual([2]);
    const newest = listed.versions[0]!.commit;
    expect(await notebook.versionSummaries(id, [newest])).toEqual({ [newest]: '+1 −0 line' });
    expect(log).toHaveBeenCalledTimes(1);
    // Its id is the list's own (the whole list calls it 3): the commit names it.
    const byCommit = await notebook.versionDetail(id, 2, newest);
    const whole = await notebook.versionDetail(id, 3);
    expect(byCommit.markdown).toBe(whole.markdown);
    expect(byCommit.diff).toEqual(whole.diff);
    await expect(notebook.versionDetail(id, 2, 'f'.repeat(40))).rejects.toThrow('No such version');
  });

  it('reads the writer from the commit trailer', () => {
    expect(
      commitWriter(
        'Penmoss: 1 note [skip ci]\n\nPenmoss-Writer: 01JBW000000000000000000000 (agent "Claude Code")\n',
      ),
    ).toEqual({ id: '01JBW000000000000000000000', kind: 'agent', label: 'Claude Code' });
    expect(commitWriter('Some commit')).toBeNull();
  });
});

describe('restore and revert (A80, A81)', () => {
  it('restores a version as a new change that syncs to another device', async () => {
    const { a, b, id } = await threeWriters();
    const notebook = new LocalNotebook(a.ops, Date.now, async () => {
      await a.engine.sync();
    });
    const restored = await notebook.restoreVersion(id, 1);
    expect(restored).toMatchObject({ id, changed: true });
    expect(bodyMarkdown(a.engine.replica.note(id)!)).toBe('first line\n');
    // Again: nothing to change.
    expect((await notebook.restoreVersion(id, 1)).changed).toBe(false);
    await a.engine.sync();
    await b.engine.sync();
    expect(bodyMarkdown(b.engine.replica.note(id)!)).toBe('first line\n');
    // The restore is itself a version, so it can be undone too.
    expect((await notebook.versions(id)).versions[0]!.id).toBe(4);
  });

  it('reverts just the agent’s edit, keeping the later human edit', async () => {
    const { a, b, id } = await threeWriters();
    const notebook = new LocalNotebook(a.ops, Date.now, async () => {
      await a.engine.sync();
    });
    const reverted = await notebook.revertVersion(id, 2);
    expect(reverted).toMatchObject({ id, changed: true, conflicts: [] });
    expect(bodyMarkdown(a.engine.replica.note(id)!)).toBe('first line\n\nlater human line\n');
    expect((await notebook.revertVersion(id, 2)).changed).toBe(false);
    await a.engine.sync();
    await b.engine.sync();
    expect(bodyMarkdown(b.engine.replica.note(id)!)).toBe('first line\n\nlater human line\n');
  });

  it('reports an overlap: a later edit to the agent’s own line is kept', async () => {
    const { a, id } = await threeWriters();
    // Ryan rewrites the agent's line afterwards.
    const doc = a.engine.replica.note(id)!;
    const paragraph = doc.get(NOTE_ROOT).get(1) as Y.Node;
    doc.transact(() => paragraph.insert(paragraph.length, ' (checked by Ryan)'));
    await a.engine.sync();
    const notebook = new LocalNotebook(a.ops);
    const reverted = await notebook.revertVersion(id, 2);
    expect(reverted.conflicts).toHaveLength(1);
    expect(reverted.conflicts[0]).toMatchObject({ part: 'body' });
    expect(bodyMarkdown(a.engine.replica.note(id)!)).toContain('agent line (checked by Ryan)');
  });
});

describe('what History shows and undoes beyond the text', () => {
  const synced = (clone: TestClone) =>
    new LocalNotebook(clone.ops, Date.now, async () => {
      await clone.engine.sync();
    });

  it('an agent’s change to properties shows in its version and is reverted, later ones kept', async () => {
    const { a, agent, id } = await threeWriters();
    synced(a).edit(id, { op: 'properties', properties: { status: 'Draft', rating: 3 } }, null);
    await a.engine.sync();
    await agent.engine.sync();
    synced(agent).edit(id, { op: 'properties', properties: { status: 'Done', due: 'soon' } }, null);
    await agent.engine.sync();
    await a.engine.sync();
    const notebook = synced(a);
    notebook.edit(id, { op: 'properties', properties: { rating: 5, due: 'later' } }, null);
    await a.engine.sync();
    const agents = (await notebook.versions(id)).versions.find((v) => v.id === 5)!;
    expect(agents.summary).toBe('Properties changed');
    expect((await notebook.versionDetail(id, 5)).markdown).toContain('status: Done');
    const reverted = await notebook.revertVersion(id, 5);
    expect(reverted.changed).toBe(true);
    expect(reverted.conflicts).toMatchObject([
      { part: 'property', ours: ['due: later'], theirs: [] },
    ]);
    expect(readProperties(a.engine.replica.note(id)!)).toEqual([
      { name: 'status', value: 'Draft' },
      { name: 'rating', value: 5 },
      { name: 'due', value: 'later' },
    ]);
  });

  it('a description someone wrote shows, and is reverted and restored', async () => {
    const { a, id } = await threeWriters();
    const notebook = synced(a);
    const describe = async (description: string) => {
      notebook.edit(id, { op: 'properties', description }, null);
      await a.engine.sync();
    };
    await describe('About beds');
    await describe('About seeds');
    const said = async () => (await notebook.versionDetail(id, 5)).diff;
    expect((await notebook.versions(id)).versions[0]!.summary).toBe('Description changed');
    expect(await said()).toContainEqual({ op: 'add', line: 'description: About seeds' });
    const now = () => readDescription(a.engine.replica.note(id)!);
    await notebook.revertVersion(id, 5);
    expect(now()).toBe('About beds');
    await notebook.restoreVersion(id, 5);
    expect(now()).toBe('About seeds');
    // A version from before anyone described it takes none away.
    await notebook.restoreVersion(id, 1);
    expect(now()).toBe('About seeds');
  });

  it('a change to a base’s view is reverted, and the views added since stay', async () => {
    const { a } = await threeWriters();
    const notebook = synced(a);
    const base = notebook.createBase({ folderId: null, title: 'Reading' });
    await a.engine.sync();
    const doc = a.engine.replica.note(base)!;
    const first = readBase(doc).views[0]!;
    setView(doc, { ...first, name: 'Renamed' });
    setFilters(doc, 'rating > 3');
    await a.engine.sync();
    setView(doc, { id: 'later', name: 'Later', type: 'table' });
    await a.engine.sync();
    expect((await notebook.revertVersion(base, 2)).changed).toBe(true);
    const now = readBase(doc);
    expect(now.views.map((view) => view.name)).toEqual([first.name, 'Later']);
    expect(now.filters).toBeUndefined();
  });

  it('a version keeps its number, and is the one restored, past the thousand History lists', async () => {
    const { a, id } = await threeWriters();
    const transport = a.engine.transport;
    const log = transport.log.bind(transport);
    // As a note with more versions than are listed: the log gives only the newest three.
    vi.spyOn(transport, 'log').mockImplementation(async (options) =>
      (await log(options)).slice(0, 3),
    );
    const notebook = synced(a);
    const [, second] = (await notebook.versions(id)).versions;
    expect(second!.id).toBe(2);
    const text = (await notebook.versionDetail(id, 2)).markdown;
    append(a, id, 'one more');
    await notebook.restoreVersion(id, 2);
    expect(versionMarkdown(a.engine.replica.note(id)!)).toBe(text);
    await a.engine.sync();
    const after = (await notebook.versions(id)).versions;
    expect(after.map((v) => v.id)).toEqual([5, 4, 3]);
    expect((await notebook.versions(id)).versions[2]!.commit).toBe(after[2]!.commit);
  });
});

describe('restore and revert save the note as it is first (as the server does)', () => {
  it('an edit not committed yet becomes a version before the restore, so the restore can be undone', async () => {
    const { a, b, id } = await threeWriters();
    append(a, id, 'typed, never synced');
    const notebook = new LocalNotebook(a.ops, Date.now, async () => {
      await a.engine.sync();
    });
    expect((await notebook.restoreVersion(id, 1)).changed).toBe(true);
    // Version 4 holds the edit as it was; the restore comes after it.
    const detail = await notebook.versionDetail(id, 4);
    expect(detail.markdown).toContain('typed, never synced');
    await a.engine.sync();
    await b.engine.sync();
    expect(bodyMarkdown(b.engine.replica.note(id)!)).toBe('first line\n');
    expect((await notebook.versions(id)).versions.map((v) => v.id)).toEqual([5, 4, 3, 2, 1]);
  });

  it('a revert too; and with no way to commit, an uncommitted note is refused, not lost', async () => {
    const { a, id } = await threeWriters();
    append(a, id, 'typed, never synced');
    const offline = new LocalNotebook(a.ops);
    await expect(offline.revertVersion(id, 2)).rejects.toMatchObject({ status: 409 });
    await expect(offline.restoreVersion(id, 1)).rejects.toMatchObject({ status: 409 });
    expect(bodyMarkdown(a.engine.replica.note(id)!)).toContain('typed, never synced');
    const notebook = new LocalNotebook(a.ops, Date.now, async () => {
      await a.engine.sync();
    });
    expect((await notebook.revertVersion(id, 2)).changed).toBe(true);
    expect((await notebook.versionDetail(id, 4)).markdown).toContain('agent line');
  });
});

describe('the local MCP’s history tools (A830, A858)', () => {
  it('get_history, save_version, restore_version and revert_edit answer as /mcp does', async () => {
    const { a, id } = await threeWriters();
    let synced = 0;
    const notebook = new LocalNotebook(a.ops, Date.now, async () => {
      synced++;
      await a.engine.sync();
    });
    const mcp = new LocalMcpServer({ use: async (_write, run) => run(notebook) }, 'work');
    let next = 1;
    const tool = async (name: string, args: Record<string, unknown>) => {
      const reply = await mcp.line(
        JSON.stringify({
          jsonrpc: '2.0',
          id: next++,
          method: 'tools/call',
          params: { name, arguments: args },
        }),
      );
      return (JSON.parse(reply!) as { result: { isError?: boolean; structuredContent: never } })
        .result;
    };
    const listed = await tool('get_history', { id });
    expect(listed.isError).toBeUndefined();
    expect(listed.structuredContent).toMatchObject({
      id,
      versions: [
        { id: 3, reason: 'auto', authors: ['Mac'] },
        { id: 2, reason: 'edit', authors: ['Claude Code'], summary: '+1 −0 line' },
        { id: 1, reason: 'auto', authors: ['Mac'] },
      ],
      unversioned: null,
    });
    const detail = await tool('get_history', { id, versionId: 2 });
    expect(detail.structuredContent).toMatchObject({
      versionId: 2,
      previousId: 1,
      changes: expect.arrayContaining(['+ agent line']) as string[],
    });
    const reverted = await tool('revert_edit', { id, versionId: 2 });
    expect(reverted.structuredContent).toMatchObject({ id, changed: true, conflicts: [] });
    const saved = await tool('save_version', { id });
    expect(synced).toBe(1);
    expect(saved.structuredContent).toMatchObject({ id, saved: true, version: { id: 4 } });
    const again = await tool('save_version', { id });
    expect(again.structuredContent).toMatchObject({ saved: false, version: { id: 4 } });
    const restored = await tool('restore_version', { id, versionId: 2 });
    expect(restored.structuredContent).toMatchObject({ changed: true });
    const missing = await tool('restore_version', { id, versionId: 99 });
    expect(missing.isError).toBe(true);
  });
});
