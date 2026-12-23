/** Search made ready ahead of the first search, in slices (A2019). */
import { describe, expect, it } from 'vitest';
import { LocalNotebook } from '../src/local';
import { testNotebook } from './support/notebooks';

/** A notebook of `count` notes opened again, so no note is read yet. */
async function reopened(count: number) {
  const nb = testNotebook();
  const first = await nb.open('Phone', { create: true });
  const ids: string[] = [];
  for (let i = 0; i < count; i += 1) {
    ids.push(first.ops.createNote({ title: `Note ${i}`, markdown: `The word${i} here` }));
  }
  await first.engine.save();
  const again = await nb.open('Phone', { storage: first.storage, secrets: first.secrets });
  return { ids, clone: again, notebook: new LocalNotebook(again.ops, nb.clock) };
}

const found = async (notebook: LocalNotebook, q: string) =>
  (await notebook.search({ q, mode: 'full-text' })).results.map((result) => result.id);

/** A clock that moves on at every look, so each note is a slice of its own. */
const ticking = () => {
  let time = 0;
  return () => (time += 20);
};

describe('warmSearch (A2019)', () => {
  it('reads every note between pauses, and the first search then reads none', async () => {
    const { ids, clone, notebook } = await reopened(30);
    let pauses = 0;
    const done = await notebook.warmSearch({
      now: ticking(),
      pause: () => Promise.resolve(void pauses++),
      stopped: () => false,
    });
    expect(done).toBe(true);
    expect(pauses).toBeGreaterThanOrEqual(29);
    const read = clone.engine.replica.decodedCount;
    expect(await found(notebook, 'word7')).toEqual([ids[7]]);
    expect(clone.engine.replica.decodedCount).toBe(read);
  });

  it('stops when told, and a search or another go finishes it', async () => {
    const { ids, notebook } = await reopened(30);
    let pauses = 0;
    const options = {
      now: ticking(),
      pause: () => Promise.resolve(void pauses++),
      stopped: () => pauses >= 5,
    };
    expect(await notebook.warmSearch(options)).toBe(false);
    expect(pauses).toBe(5);
    expect(await found(notebook, 'word29')).toEqual([ids[29]]);
    expect(await notebook.warmSearch({ ...options, stopped: () => false })).toBe(true);
    expect(await found(notebook, 'word0')).toEqual([ids[0]]);
  });

  it('finds what is there now when notes changed, went or came while it paused', async () => {
    const { ids, notebook } = await reopened(30);
    let pauses = 0;
    let made = '';
    await notebook.warmSearch({
      now: ticking(),
      pause: () => {
        pauses++;
        if (pauses === 10) {
          // One already indexed and one still to come, each way.
          notebook.trash(ids[1]!);
          notebook.trash(ids[25]!);
          for (const id of [ids[2]!, ids[26]!]) {
            notebook.edit(id, { op: 'append', markdown: 'zebra' }, null);
          }
          made = notebook.create({ title: 'Later', markdown: 'zebra too' }).reply.id;
        }
        return Promise.resolve();
      },
      stopped: () => false,
    });
    expect((await found(notebook, 'zebra')).sort()).toEqual([ids[2]!, ids[26]!, made].sort());
    expect(await found(notebook, 'word1')).not.toContain(ids[1]);
    expect(await found(notebook, 'word25')).toEqual([]);
  });
});
