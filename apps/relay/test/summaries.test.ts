/**
 * The relay keeps each note's summary beside its doc (A1792), in the same transaction; a deleted
 * note's goes with it, and one that cannot be read is left out (its doc is decoded instead).
 */
import { EMPTY_META, SUMMARY_VERSION, type StoredSummary } from '@penmoss/git-notebook';
import { describe, expect, it } from 'vitest';
import { BlobStorage, MemoryBlobs, PrefixedBlobs } from '../src/storage';

const ID = '01M62F9N00NQ2Y89SH74ZEJVPT';
const OTHER = '01M62F9N00NQ2Y89SH74ZEJVPV';
const summary: StoredSummary = {
  title: 'Plan',
  key: null,
  deleted: false,
  base: false,
  kind: 'note',
  ext: null,
  period: null,
  links: [OTHER],
  unresolved: ['Trip'],
  pending: false,
  clients: [7],
  v: SUMMARY_VERSION,
  size: 3,
  hash: 42,
};

describe('summaries in the relay', () => {
  it('are saved with their docs, loaded, and deleted with them', async () => {
    const blobs = new MemoryBlobs();
    const storage = new BlobStorage(new PrefixedBlobs(blobs, 'nb:'));
    await storage.save({
      workspace: null,
      notes: new Map([
        [ID, new Uint8Array([1, 2, 3])],
        [OTHER, new Uint8Array([4])],
      ]),
      meta: EMPTY_META,
      summaries: new Map([
        [ID, summary],
        [OTHER, { ...summary, title: 'Other', links: [] }],
      ]),
    });
    let loaded = await storage.load();
    expect(loaded!.summaries!.get(ID)).toEqual(summary);
    await storage.save({
      workspace: null,
      notes: new Map([[OTHER, null]]),
      meta: EMPTY_META,
      summaries: new Map([[OTHER, null]]),
    });
    loaded = await storage.load();
    expect([...loaded!.summaries!.keys()]).toEqual([ID]);
    // Damaged: left out, not a failed load.
    blobs.put(`nb:summary:${ID}`, new TextEncoder().encode('{ not json'));
    loaded = await storage.load();
    expect(loaded!.summaries!.size).toBe(0);
    expect(loaded!.notes.size).toBe(1);
  });
});
