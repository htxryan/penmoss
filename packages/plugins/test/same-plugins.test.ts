import { describe, expect, it } from 'vitest';
import { foldersToCopy } from '../src/same-plugins';

const manifest = (id: string, version: string) =>
  JSON.stringify({
    id,
    name: 'Example',
    version,
    api: 1,
    description: 'An example.',
    author: 'Example',
    kinds: [
      {
        id: 'thing',
        name: 'Thing',
        icon: 'file',
        storage: 'files',
        extension: 'thing',
        viewer: 'v.html',
      },
    ],
  });
const board = { folder: 'board', manifest: manifest('com.example.board', '1.0.0'), origin: null };
const tally = {
  folder: 'tally',
  manifest: manifest('com.example.tally', '2.0.0'),
  origin: '{"repo":"x/tally"}',
};

describe('Same Plugins in Every Notebook (PEN-338)', () => {
  it('copies each folder the other notebook lacks', () => {
    expect(foldersToCopy([board, tally], [])).toEqual(['board', 'tally']);
  });

  it('copies one held otherwise: another version, or from elsewhere', () => {
    expect(
      foldersToCopy(
        [board, tally],
        [{ ...board, manifest: manifest('com.example.board', '0.9.0') }, tally],
      ),
    ).toEqual(['board']);
    expect(foldersToCopy([tally], [{ ...tally, origin: null }])).toEqual(['tally']);
  });

  it('copies nothing when they match, and never a folder that can’t be read', () => {
    expect(foldersToCopy([board, tally], [tally, board])).toEqual([]);
    expect(foldersToCopy([{ folder: 'broken', manifest: null }], [])).toEqual([]);
    expect(foldersToCopy([{ folder: 'odd', manifest: '{"id": 3}' }], [])).toEqual([]);
  });

  it('leaves a plugin only the other notebook holds', () => {
    expect(foldersToCopy([board], [board, tally])).toEqual([]);
  });
});
