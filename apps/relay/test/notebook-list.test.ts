import { describe, expect, it, vi } from 'vitest';
import {
  appListCall,
  applyKeepName,
  placesOf,
  readNotebookList,
  removeNotebook,
  replaceNotebookToken,
  setNotebookPlugins,
  writeNotebookList,
} from '../src/notebook-list';
import { prefixOf } from '../src/relay';
import { MemoryBlobs, PrefixedBlobs } from '../src/storage';

const NOTEBOOK = { repository: 'ryan/notes', branch: 'main', root: '' } as const;
const KEY = 'ryan/notes#main:';

describe('notebook-list DO helpers', () => {
  it('applies keepName only when id or name changed', () => {
    const blobs = new MemoryBlobs();
    writeNotebookList(blobs, [NOTEBOOK]);
    expect(applyKeepName(blobs, KEY, 'nb-1', 'Personal')).toBe(true);
    expect(readNotebookList(blobs)).toEqual([{ ...NOTEBOOK, id: 'nb-1', name: 'Personal' }]);
    expect(applyKeepName(blobs, KEY, 'nb-1', 'Personal')).toBe(false);
    expect(applyKeepName(blobs, 'other/repo#main:', 'nb-2', 'Other')).toBe(false);
    expect(placesOf(readNotebookList(blobs))[0]).toMatchObject({
      repository: 'ryan/notes',
      id: 'nb-1',
      name: 'Personal',
      access: { kind: 'app' },
    });
  });

  it('removes a notebook after flushing, clearing its cached copy and dropping writers', async () => {
    const blobs = new MemoryBlobs();
    writeNotebookList(blobs, [NOTEBOOK]);
    const copy = new PrefixedBlobs(blobs, prefixOf(NOTEBOOK));
    copy.put('note:1', new Uint8Array([1, 2, 3]));
    const flush = vi.fn(() => Promise.resolve(undefined));
    const dropWriters = vi.fn();

    expect(await removeNotebook(blobs, KEY, { flush, dropWriters })).toEqual({
      name: 'ryan/notes',
    });
    expect(flush).toHaveBeenCalledWith(KEY);
    expect(dropWriters).toHaveBeenCalledWith(KEY);
    expect(readNotebookList(blobs)).toEqual([]);
    expect(copy.keys('')).toEqual([]);
    expect(await removeNotebook(blobs, KEY, { flush, dropWriters })).toEqual({
      problem: 'It isn’t served any more.',
    });
  });

  it('keeps the notebook when flush fails', async () => {
    const blobs = new MemoryBlobs();
    writeNotebookList(blobs, [NOTEBOOK]);
    const dropWriters = vi.fn();
    const res = await removeNotebook(blobs, KEY, {
      flush: () => Promise.reject(new Error('offline')),
      dropWriters,
    });
    expect(res).toEqual({
      problem: 'Its edits couldn’t be pushed, so it stays: offline Try again once GitHub answers.',
    });
    expect(readNotebookList(blobs)).toHaveLength(1);
    expect(dropWriters).not.toHaveBeenCalled();
  });

  it('toggles notebook own plugins on and off', () => {
    const blobs = new MemoryBlobs();
    writeNotebookList(blobs, [NOTEBOOK]);
    expect(setNotebookPlugins(blobs, KEY, true)).toEqual({ name: 'ryan/notes' });
    expect(readNotebookList(blobs)[0]?.plugins).toBe(true);
    expect(setNotebookPlugins(blobs, KEY, false)).toEqual({ name: 'ryan/notes' });
    expect('plugins' in readNotebookList(blobs)[0]!).toBe(false);
    expect(setNotebookPlugins(blobs, 'missing#main:', true)).toEqual({
      problem: 'This relay doesn’t serve that notebook.',
    });
  });

  it('replaces a token-backed notebook token only when access succeeds', async () => {
    const blobs = new MemoryBlobs();
    writeNotebookList(blobs, [NOTEBOOK, { ...NOTEBOOK, branch: 'dev', token: 'old-tok' }]);
    expect(
      await replaceNotebookToken(blobs, KEY, 'new-tok', () => Promise.resolve(['main'])),
    ).toEqual({ problem: 'It isn’t reached by a token.' });

    const devKey = 'ryan/notes#dev:';
    expect(await replaceNotebookToken(blobs, devKey, '', () => Promise.resolve(['dev']))).toEqual({
      problem: 'Paste the new token.',
    });
    expect(
      await replaceNotebookToken(blobs, devKey, 'bad-tok', () =>
        Promise.resolve({ problem: 'bad access' }),
      ),
    ).toEqual({ problem: 'bad access' });
    expect(readNotebookList(blobs)[1]?.token).toBe('old-tok');

    expect(
      await replaceNotebookToken(blobs, devKey, 'good-tok', () => Promise.resolve(['dev'])),
    ).toEqual({ name: 'ryan/notes' });
    expect(readNotebookList(blobs)[1]?.token).toBe('good-tok');
  });

  it('translates removeNotebook and setToken appListCall into Mac bridge answers', async () => {
    const remove = vi.fn(() => Promise.resolve({ name: 'ryan/notes' }));
    const replaceToken = vi.fn(() => Promise.resolve({ name: 'ryan/notes' }));
    const actions = {
      notebooks: () => Promise.resolve([{ key: KEY, id: 'nb-1' }]),
      remove,
      replaceToken,
    };
    expect(await appListCall('removeNotebook', [123], actions)).toBeNull();
    expect(await appListCall('removeNotebook', [KEY], actions)).toEqual({
      ok: true,
      value: { notebookId: 'nb-1' },
    });
    expect(await appListCall('setToken', [KEY, '   '], actions)).toMatchObject({
      ok: false,
      error: { code: 'relay' },
    });
    expect(await appListCall('setToken', [KEY, ' tok-2 '], actions)).toEqual({
      ok: true,
      value: null,
    });
    expect(replaceToken).toHaveBeenCalledWith(KEY, 'tok-2');
  });
});
