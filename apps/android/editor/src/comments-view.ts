/**
 * A note's (or a base's) threads as the phone's Comments sheet reads them (T48, PEN-311 item 11):
 * the editor page sends them for the note it shows, and the git engine for a base, which no
 * editor shows. No editor here, so the git page can use it.
 */
import {
  isNoteThread,
  itemPlaceLabel,
  orderThreads,
  readThreads,
  type CommentAuthor,
  type CommentDelivery,
  type ItemPlaceNow,
  type ThreadData,
} from '@penmoss/model/comments';
import type * as Y from '@y/y';
import {
  COMMENT_ID,
  type AuthorView,
  type CommentView,
  type ThreadView,
} from './comments-protocol';

const authorView = (author: CommentAuthor): AuthorView => ({
  kind: author.kind,
  label: author.label,
});

export function threadView(
  thread: ThreadData,
  orphaned: boolean,
  /** Where a thread on a plug-in item's file is now (PEN-297 T8). */
  item?: ItemPlaceNow,
): ThreadView {
  // On the note as a whole (T52 item 5): no passage, so never orphaned.
  const note = isNoteThread(thread);
  const comments: CommentView[] = thread.comments
    .filter((comment) => COMMENT_ID.test(comment.id))
    .map((comment) => ({
      id: comment.id,
      author: authorView(comment.author),
      body: comment.body,
      at: comment.at,
      ...(comment.edited !== undefined ? { edited: comment.edited } : {}),
      ...(comment.removed ? { removed: true as const } : {}),
    }));
  // On a file's lines, or an element (its quote is only its tag: nothing to show).
  const place = thread.place && item ? itemPlaceLabel(thread.place, item) : null;
  return {
    id: thread.id,
    status: thread.status,
    quote: place && thread.place?.element ? '' : thread.quote,
    ...(place ? { place } : {}),
    orphaned: note ? false : orphaned,
    kind: note ? 'note' : thread.anchor?.to ? 'range' : 'point',
    created: thread.created,
    author: authorView(thread.author),
    comments,
    ...(thread.target ? { target: { ...thread.target } } : {}),
    ...(thread.delivery ? { delivery: deliveryView(thread.delivery) } : {}),
    ...(thread.resolvedAt !== undefined ? { resolvedAt: thread.resolvedAt } : {}),
    ...(thread.resolvedBy ? { resolvedBy: authorView(thread.resolvedBy) } : {}),
  };
}

/** Where delivery stands, as the sheet shows it: why it failed, when the server said. */
function deliveryView(delivery: CommentDelivery): NonNullable<ThreadView['delivery']> {
  const { state, at, reason } = delivery;
  return { state, at, ...(state === 'failed' && reason ? { reason } : {}) };
}

/** Every thread of `doc`, in the sheet's order, and how many are open. */
export function phoneThreads(doc: Y.Doc): {
  readonly open: number;
  readonly threads: ThreadView[];
} {
  const threads = orderThreads(doc, readThreads(doc))
    .filter((each) => COMMENT_ID.test(each.thread.id))
    .map((each) => threadView(each.thread, each.anchor.orphaned, each.item));
  return { open: threads.filter((thread) => thread.status === 'open').length, threads };
}
