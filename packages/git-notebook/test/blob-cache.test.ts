/** The engine's blob cache keeps at most its limit in bytes, the least recently used out first (A1787). */
import { describe, expect, it } from 'vitest';
import { Layout, type GitTransport } from '../src';
import { BlobReader } from '../src/engine/blobs';

const layout = new Layout('');
const LOG = `${layout.base}notes/a.ylog`;

function transport(reads: string[][]): GitTransport {
  return {
    read: (_head: string, paths: readonly string[]) => {
      reads.push([...paths]);
      return Promise.resolve(new Map(paths.map((path) => [path, new Uint8Array(400)])));
    },
  } as unknown as GitTransport;
}

describe('the blob cache', () => {
  it('keeps at most its limit, and reads again what it let go', async () => {
    const reads: string[][] = [];
    const git = transport(reads);
    const reader = new BlobReader(layout, 1_000_000, 1_000);
    for (const blob of ['b1', 'b2', 'b3']) {
      await reader.read(git, 'head', new Map([[LOG, blob]]), [LOG]);
    }
    expect(reader.cachedBytes).toBeLessThanOrEqual(1_000);
    // b3 and b2 are kept; b1, the least recently used, went.
    await reader.read(git, 'head', new Map([[LOG, 'b3']]), [LOG]);
    await reader.read(git, 'head', new Map([[LOG, 'b2']]), [LOG]);
    expect(reads).toHaveLength(3);
    await reader.read(git, 'head', new Map([[LOG, 'b1']]), [LOG]);
    expect(reads).toHaveLength(4);
  });
});
