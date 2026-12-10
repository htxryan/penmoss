import { describe, expect, it } from 'vitest';
import { foldersToCopy } from '../src/same-plugins';

const board = { folder: 'board', manifest: '{"id":"a.board","version":"1"}', origin: null };
const tally = {
  folder: 'tally',
  manifest: '{"id":"a.tally","version":"2"}',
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
        [{ ...board, manifest: '{"id":"a.board","version":"0"}' }, tally],
      ),
    ).toEqual(['board']);
    expect(foldersToCopy([tally], [{ ...tally, origin: null }])).toEqual(['tally']);
  });

  it('copies nothing when they match, and never a folder that can’t be read', () => {
    expect(foldersToCopy([board, tally], [tally, board])).toEqual([]);
    expect(foldersToCopy([{ folder: 'broken', manifest: null }], [])).toEqual([]);
  });

  it('leaves a plugin only the other notebook holds', () => {
    expect(foldersToCopy([board], [board, tally])).toEqual([]);
  });
});
