/**
 * Comment threads (T48, D40, A770, A771): a top-level `comments` root in the note's own Yjs
 * document, beside the body, title and meta. They sync, work offline and are attributed like
 * edits, but nothing that renders a note reads them: the markdown codec, the git mirror, the
 * search index and `.md` files never see them, and version restore and revert touch only the
 * body, title and tags (`history.ts`).
 *
 * - `comments`: threadId → a thread node, its fields as attributes (`anchor`, `quote`,
 *   `status`, `created`, `author`, and `target`, `delivery`, `resolvedAt`, `resolvedBy` when
 *   set), its comments as child nodes in the order they were written (`id`, `author`, `body`,
 *   `at`, `edited`). A thread's fields merge independently, and two replies written at once
 *   both land.
 *
 * Anchors (A771) are Yjs relative positions in the body (`prosemirror`), kept as JSON: one for a
 * point, two for a range, the first bound to the quote's first character and the second to its
 * last, so text typed just outside never joins it. They are made and read through delta
 * positions (paths into the body's tree), the same in the editor and headless. A range
 * whose text is all deleted, or an anchor whose block is gone, orphans its thread, which keeps
 * its quote.
 */
export {
  MAX_COMMENTS_PER_THREAD,
  MAX_COMMENT_CHARS,
  MAX_QUOTE_CHARS,
  MAX_THREADS,
  NOTE_COMMENTS,
} from './comments/types';
export type {
  AnchorContext,
  CommentAnchor,
  CommentAuthor,
  CommentData,
  CommentDelivery,
  CommentTarget,
  DeliveryState,
  ItemPlace,
  RelativePositionJson,
  ThreadData,
  ThreadStatus,
} from './comments/types';
export { readThread, readThreads } from './comments/read';
export {
  addComment,
  createNoteThread,
  createThread,
  deleteComment,
  deleteThread,
  editComment,
  isNoteThread,
  keptQuote,
  markWaiting,
  newestOwnComment,
  setThreadAnchor,
  setThreadDelivery,
  setThreadStatus,
  setThreadTarget,
  touchesOnlyComments,
} from './comments/write';
export {
  anchorAtStart,
  anchorBetween,
  anchorForQuote,
  anchoredText,
  orderThreads,
  reanchorAcrossEdit,
  reanchorAfterUndo,
  resolveAnchor,
  shownInNote,
} from './comments/anchors';
export type { PlacedThread } from './comments/anchors';
export { anchorContext, locateThreads } from './comments/places';
export type { ThreadPlace } from './comments/places';
export { itemAnchor, itemPlaceLabel, resolveItemPlace, wholeLines } from './comments/item-places';
export type { ItemDraft, ItemPlaceNow } from './comments/item-places';
