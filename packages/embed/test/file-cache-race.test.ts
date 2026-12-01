import { mkdtempSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chunkKey } from '@penmoss/core/search';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { FileVectorCache } from '../src/file-cache';

/** Holds the next file write until `release`, so a test can run another process in between. */
const gate = vi.hoisted(() => {
  let armed = false;
  let hit: () => void = () => undefined;
  let open: () => void = () => undefined;
  return {
    arm() {
      armed = true;
      const reached = new Promise<void>((resolve) => (hit = resolve));
      const released = new Promise<void>((resolve) => (open = resolve));
      return { reached, released, release: () => open() };
    },
    async pass(released: () => Promise<void>) {
      if (!armed) return;
      armed = false;
      hit();
      await released();
    },
  };
});

let held: Promise<void> = Promise.resolve();
vi.mock('node:fs/promises', async (importOriginal) => {
  const fs = await importOriginal<typeof import('node:fs/promises')>();
  const wrap = <T extends (...args: never[]) => Promise<unknown>>(write: T) =>
    (async (...args: Parameters<T>) => {
      await gate.pass(() => held);
      return write(...args);
    }) as T;
  return {
    ...fs,
    writeFile: wrap(fs.writeFile),
    open: async (...args: Parameters<typeof fs.open>) => {
      const handle = await fs.open(...args);
      handle.write = wrap<typeof handle.write>(handle.write.bind(handle));
      return handle;
    },
  };
});

const MODEL = 'tiny@01234567/4/p1';
let home: string;
beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), 'penmoss-vectors-'));
});
afterEach(() => rm(home, { recursive: true, force: true }));

const cache = (writer: string) =>
  new FileVectorCache({ home, model: MODEL, dimensions: 4, writer });
const entries = async (...ns: number[]) =>
  new Map(
    await Promise.all(
      ns.map(
        async (n) =>
          [await chunkKey(MODEL, `chunk ${n}`), Float32Array.from([n, n, n, n])] as const,
      ),
    ),
  );

it('keeps both processes’ vectors when one appends while the other creates the segment (PEN-206)', async () => {
  const [first, second] = [await entries(1, 2), await entries(3, 4)];
  // The first `mcp` process stops at its first write, as it creates the new segment.
  const { reached, released, release } = gate.arm();
  held = released;
  const slow = cache('mcp').put(first);
  await reached;
  // A second `mcp` process (another agent's MCP server) writes its vectors meanwhile.
  await cache('mcp').put(second);
  release();
  await slow;
  const all = await cache('cli').get([...first.keys(), ...second.keys()]);
  expect(all.size).toBe(4);
});
