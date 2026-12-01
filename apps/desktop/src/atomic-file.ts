/**
 * Writing a file whole or not at all: the text goes to a sibling file of its own (0600), is
 * flushed to disk, then renamed over the file, so a crash or a second writer never leaves half
 * a file. Every store the main process keeps in its folder writes through these.
 */
import { closeSync, fsyncSync, openSync, renameSync, writeSync } from 'node:fs';
import { open, rename } from 'node:fs/promises';

/** A sibling name no other writer, in this process or another, will pick. */
function temporaryFor(path: string): string {
  return `${path}.${process.pid}.${Math.random().toString(36).slice(2)}.tmp`;
}

export async function writeFileAtomic(path: string, text: string): Promise<void> {
  const temporary = temporaryFor(path);
  const handle = await open(temporary, 'wx', 0o600);
  try {
    await handle.writeFile(text);
    await handle.sync();
  } finally {
    await handle.close();
  }
  await rename(temporary, path);
}

export function writeFileAtomicSync(path: string, text: string): void {
  const temporary = temporaryFor(path);
  const fd = openSync(temporary, 'wx', 0o600);
  try {
    writeSync(fd, text);
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
  renameSync(temporary, path);
}
