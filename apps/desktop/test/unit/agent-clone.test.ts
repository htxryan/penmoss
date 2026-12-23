/**
 * An agent's clone made in a worker thread (A2037): what main gets back, and the gits it knows
 * of. The two sides talk over structured clones here, as threads do; the Electron suite runs the
 * bundled worker.
 */
import { EventEmitter } from 'node:events';
import { CliError } from '@penmoss/cli/node';
import { describe, expect, it, vi } from 'vitest';
import { fromWorker, serveClone, type CloneWorker } from '../../src/agent-clone';

const INPUT = { remote: 'file:///r.git', branch: 'main', dir: '', name: 'notes-agent' };
const ADD = { add: INPUT };
type Notebooks = Parameters<typeof serveClone>[0];
type Add = Notebooks['add'];
type Sync = Notebooks['sync'];
const sync: Sync = () => Promise.reject(new Error('not asked'));
type Made = Awaited<ReturnType<Add>>;

function worker() {
  const events = new EventEmitter();
  const terminate = vi.fn(() => Promise.resolve(0));
  const post = (message: unknown) => void events.emit('message', structuredClone(message));
  return { events, terminate, post, worker: Object.assign(events, { terminate }) as CloneWorker };
}

function gits() {
  const told: string[] = [];
  return {
    told,
    started: (pid: number) => void told.push(`started ${pid}`),
    ended: (pid: number) => void told.push(`ended ${pid}`),
  };
}

describe('an agent’s clone in a worker (A2037)', () => {
  it('answers with the clone made, and ends the worker', async () => {
    const side = worker();
    const made = { entry: { name: 'notes-agent' }, created: false, sync: {} } as unknown as Made;
    const add = vi.fn<Add>(() => Promise.resolve(made));
    const added = fromWorker(side.worker, gits());
    await serveClone({ add, sync }, ADD, side.post);
    await expect(added).resolves.toEqual(made);
    expect(add).toHaveBeenCalledWith(INPUT);
    expect(side.terminate).toHaveBeenCalledOnce();
  });

  it('finishes the first sync of a clone by its name', async () => {
    const side = worker();
    const synced = { notebook: 'notes-agent' } as unknown as Awaited<ReturnType<Sync>>;
    const asked = vi.fn<Sync>(() => Promise.resolve(synced));
    const done = fromWorker(side.worker, gits());
    await serveClone(
      { add: () => Promise.reject(new Error('not asked')), sync: asked },
      { sync: 'notes-agent' },
      side.post,
    );
    await expect(done).resolves.toEqual(synced);
    expect(asked).toHaveBeenCalledWith('notes-agent');
  });

  it('refuses with the CLI’s own error, its code and hints', async () => {
    const side = worker();
    const refusal = new CliError(4, 'No notebook yet.', 'notebook_not_there', { dir: '' }, ['Go.']);
    const added = fromWorker(side.worker, gits());
    void serveClone({ add: () => Promise.reject(refusal), sync }, ADD, side.post);
    const error = await added.catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(CliError);
    expect(error).toMatchObject({
      exitCode: 4,
      message: 'No notebook yet.',
      code: 'notebook_not_there',
      details: { dir: '' },
      hints: ['Go.'],
    });
    expect(side.terminate).toHaveBeenCalledOnce();
  });

  it('passes any other failure on by its message', async () => {
    const side = worker();
    const added = fromWorker(side.worker, gits());
    void serveClone({ add: () => Promise.reject(new Error('disk full')), sync }, ADD, side.post);
    await expect(added).rejects.toThrow('disk full');
  });

  it('tells main of each git, and kills those of a worker that died', async () => {
    const side = worker();
    const known = gits();
    const kill = vi.fn();
    const added = fromWorker(side.worker, known, kill);
    side.post({ git: 'started', pid: 11 });
    side.post({ git: 'ended', pid: 11 });
    side.post({ git: 'started', pid: 12 });
    side.events.emit('exit', 1);
    await expect(added).rejects.toThrow('the worker ended (1)');
    expect(kill.mock.calls).toEqual([[12]]);
    expect(known.told).toEqual(['started 11', 'ended 11', 'started 12', 'ended 12']);
  });
});
