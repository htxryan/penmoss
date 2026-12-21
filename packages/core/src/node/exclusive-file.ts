/**
 * The file-lock primitive under the notebook lock (A839, `git-notebook/src/node/lock.ts`) and the
 * indexer lease (A1157, `embed/src/lease.ts`): a file made only if absent (O_EXCL), read back with
 * what identifies that very file, removed only while it is still the one judged, and a short
 * `<path>.takeover` guard so two processes taking over a dead holder's file never remove the one
 * the other just made (A847, A1373). Each lock keeps its own policy (who counts as gone, how long
 * to wait, heartbeats); this holds the file mechanics they share.
 */
import { randomUUID } from 'node:crypto';
import { link, open, rename, unlink } from 'node:fs/promises';
import { bestEffort } from '../best-effort';

/** A file as read: its bytes, and the inode and modification time that identify this copy. */
export interface FileStamp {
  readonly text: string;
  readonly ino: number;
  readonly mtimeMs: number;
}

/** Whether two reads saw the same file, unchanged (same inode, bytes and modification time). */
export const sameStamp = (a: FileStamp | undefined, b: FileStamp): boolean =>
  a !== undefined && a.ino === b.ino && a.text === b.text && a.mtimeMs === b.mtimeMs;

/** Creates `path` holding `text`, only if it doesn't exist. Answers whether this call made it. */
export async function createExclusive(path: string, text: string, mode = 0o600): Promise<boolean> {
  let handle;
  try {
    handle = await open(path, 'wx', mode);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'EEXIST') return false;
    throw error;
  }
  try {
    await handle.writeFile(text);
  } finally {
    await handle.close();
  }
  return true;
}

/** Reads `path` and what identifies it, or undefined when it isn't there. */
export async function readStamp(path: string): Promise<FileStamp | undefined> {
  let handle;
  try {
    handle = await open(path, 'r');
  } catch {
    return undefined;
  }
  try {
    const [text, info] = await Promise.all([handle.readFile('utf8'), handle.stat()]);
    return { text, ino: info.ino, mtimeMs: info.mtimeMs };
  } finally {
    await handle.close();
  }
}

/**
 * Removes `path`, but only while it is still `seen` (A1373): it is moved aside first, and put
 * back if what moved is another file (a link fails rather than overwrite a newer one). Answers
 * whether `seen` is gone.
 */
export async function removeIfUnchanged(path: string, seen: FileStamp): Promise<boolean> {
  const aside = `${path}.stale-${randomUUID()}`;
  try {
    await rename(path, aside);
  } catch {
    return false;
  }
  if (!sameStamp(await readStamp(aside), seen)) {
    await bestEffort(link(aside, path));
    await bestEffort(unlink(aside));
    return false;
  }
  await bestEffort(unlink(aside));
  return true;
}

export type Guarded<T> =
  | { readonly ran: true; readonly value: T }
  /** `busy`: another process holds the guard now; otherwise a stale guard was cleared. */
  | { readonly ran: false; readonly busy: boolean };

/**
 * Runs `fn` while holding `<path>.takeover`, an O_EXCL guard, so one process at a time takes over
 * `path`. When another holds it, `fn` doesn't run; a guard older than `staleMs` was left by a
 * process that died holding it, and is cleared for the next try.
 */
export async function withTakeoverGuard<T>(
  path: string,
  fn: () => Promise<T>,
  options: { readonly staleMs: number; readonly now?: () => number },
): Promise<Guarded<T>> {
  const guard = `${path}.takeover`;
  const mine = `${JSON.stringify({ pid: process.pid, token: randomUUID() })}\n`;
  if (!(await createExclusive(guard, mine))) {
    const other = await readStamp(guard);
    if (other && (options.now ?? Date.now)() - other.mtimeMs > options.staleMs) {
      await removeIfUnchanged(guard, other);
      return { ran: false, busy: false };
    }
    return { ran: false, busy: other !== undefined };
  }
  try {
    return { ran: true, value: await fn() };
  } finally {
    const held = await readStamp(guard);
    if (held?.text === mine) await bestEffort(unlink(guard));
  }
}

/** Whether a process with this pid runs on this machine (EPERM: it runs as someone else). */
export function processAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return true;
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'EPERM';
  }
}
