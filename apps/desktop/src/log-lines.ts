/**
 * Reading and cutting the Mac app's log files a chunk at a time (PEN-137, Local logs; T21 of
 * PEN-219 moved them out of log-file.ts): never a whole file in memory.
 */
import { createReadStream, createWriteStream } from 'node:fs';
import { open, rename, stat, unlink, utimes, type FileHandle } from 'node:fs/promises';
import { pipeline } from 'node:stream/promises';
import { lineTime } from '@penmoss/core/analytics';

/** Bytes read at a time, backwards or forwards. */
const CHUNK = 64 * 1024;

/** The lines of `path`, newest first, read backwards a chunk at a time. */
export async function* linesBackwards(path: string, chunk = CHUNK): AsyncGenerator<string> {
  let handle: FileHandle;
  try {
    handle = await open(path, 'r');
  } catch {
    return;
  }
  try {
    const { size } = await handle.stat();
    let position = size;
    let rest = Buffer.alloc(0);
    while (position > 0) {
      const length = Math.min(chunk, position);
      position -= length;
      const buffer = Buffer.alloc(length);
      await handle.read(buffer, 0, length, position);
      const data = rest.length > 0 ? Buffer.concat([buffer, rest]) : buffer;
      let end = data.length;
      for (let index = data.length - 1; index >= 0; index--) {
        if (data[index] !== 0x0a) continue;
        if (index + 1 < end) yield data.toString('utf8', index + 1, end);
        end = index;
      }
      rest = Buffer.from(data.subarray(0, end));
    }
    if (rest.length > 0) yield rest.toString('utf8');
  } finally {
    await handle.close();
  }
}

/**
 * Where the first line at or after `cutoff` starts in `path` (a line without a time belongs to
 * the line before it), reading forwards from the start; the file's size when every line is older.
 */
export async function offsetFrom(path: string, cutoff: number): Promise<number> {
  const handle = await open(path, 'r');
  try {
    const { size } = await handle.stat();
    let position = 0;
    let lineStart = 0;
    let pending = Buffer.alloc(0);
    while (position < size) {
      const length = Math.min(CHUNK, size - position);
      const buffer = Buffer.alloc(length);
      await handle.read(buffer, 0, length, position);
      position += length;
      const data = pending.length > 0 ? Buffer.concat([pending, buffer]) : buffer;
      let start = 0;
      for (let index = 0; index < data.length; index++) {
        if (data[index] !== 0x0a) continue;
        const time = lineTime(data.toString('utf8', start, Math.min(index, start + 40)) + ' ');
        if (time !== null && time >= cutoff) return lineStart;
        lineStart += index + 1 - start;
        start = index + 1;
      }
      pending = Buffer.from(data.subarray(start));
    }
    if (pending.length > 0) {
      const time = lineTime(pending.toString('utf8', 0, Math.min(pending.length, 40)) + ' ');
      if (time !== null && time >= cutoff) return lineStart;
    }
    return size;
  } finally {
    await handle.close();
  }
}

/** Where the line after byte `from` starts (so a cut keeps whole lines); the size if none. */
export async function lineAfter(path: string, from: number): Promise<number> {
  const handle = await open(path, 'r');
  try {
    const { size } = await handle.stat();
    let position = Math.max(0, from);
    while (position < size) {
      const length = Math.min(CHUNK, size - position);
      const buffer = Buffer.alloc(length);
      await handle.read(buffer, 0, length, position);
      const index = buffer.indexOf(0x0a);
      if (index !== -1) return position + index + 1;
      position += length;
    }
    return size;
  } finally {
    await handle.close();
  }
}

/**
 * Keeps `path` from byte `offset` on, by a streaming copy renamed over it. The copy keeps the
 * file's times: its newest line is as old as it was.
 */
export async function dropHead(path: string, offset: number): Promise<void> {
  if (offset <= 0) return;
  const info = await stat(path);
  if (offset >= info.size) {
    await unlink(path);
    return;
  }
  const temporary = `${path}.trim`;
  await pipeline(
    createReadStream(path, { start: offset }),
    createWriteStream(temporary, { mode: 0o600 }),
  );
  await utimes(temporary, info.atime, info.mtime);
  await rename(temporary, path);
}

export async function sizeOf(path: string): Promise<number> {
  try {
    return (await stat(path)).size;
  } catch {
    return 0;
  }
}
