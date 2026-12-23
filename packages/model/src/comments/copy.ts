/** A note's threads in a note made from it: one moved to another notebook. */
import type * as Y from '@y/y';
import { anchorBetween, resolveAnchor } from './anchors';
import { itemAnchor, resolveItemPlace } from './item-places';
import { readThreads, threadNode } from './read';
import type { CommentAnchor, ThreadData } from './types';
import { cloneThread } from './write';

/** Where a thread of `source` is in `copy`, whose text is the same; null when it had lost its place. */
function anchorIn(source: Y.Doc, copy: Y.Doc, thread: ThreadData): CommentAnchor | null {
  if (thread.place) {
    const now = resolveItemPlace(source, thread);
    return now && !now.lost ? itemAnchor(copy, now.file, now.from, now.to) : null;
  }
  const now = resolveAnchor(source, thread.anchor);
  return now.orphaned ? null : anchorBetween(copy, now.from, now.to);
}

/**
 * Puts every thread of `source` in `copy`, whose body and files are already the same: the
 * comments with their authors and times, resolved ones too, each on its passage. A thread that had
 * lost its place keeps its quote. The agent session it was sent to is the old notebook's, so it
 * isn't sent to one here.
 */
export function copyThreads(source: Y.Doc, copy: Y.Doc): void {
  const threads = readThreads(source);
  if (threads.length === 0) return;
  copy.transact(() => {
    for (const thread of threads) {
      const node = threadNode(source, thread.id)!;
      cloneThread(copy, thread.id, node, anchorIn(source, copy, thread));
    }
  });
}
