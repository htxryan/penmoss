/** Writing threads and comments, and telling comment-only changes apart (T48, A770). */
import * as Y from '@y/y';
import { anchorAtStart } from './anchors';
import { anchorContext } from './places';
import { deliveryOf, readThread, targetOf, threadNode } from './read';
import {
  type AnchorContext,
  type CommentAnchor,
  type CommentAuthor,
  type CommentData,
  type CommentDelivery,
  type CommentTarget,
  MAX_QUOTE_CHARS,
  NOTE_COMMENTS,
  type ThreadData,
  type ThreadScope,
  type ThreadStatus,
  type ItemPlace,
} from './types';

/** A quote as kept: trimmed of surrounding blank lines, at most MAX_QUOTE_CHARS. */
export function keptQuote(text: string): string {
  const trimmed = text.replace(/^\s*\n|\n\s*$/g, '');
  return trimmed.length > MAX_QUOTE_CHARS
    ? `${trimmed.slice(0, MAX_QUOTE_CHARS - 1).trimEnd()}…`
    : trimmed;
}

function writeComment(comment: CommentData): Y.Node {
  const node = new Y.Node();
  node.setAttr('id', comment.id);
  node.setAttr('author', { ...comment.author });
  node.setAttr('body', comment.body);
  node.setAttr('at', comment.at);
  return node;
}

export interface NewThread {
  readonly id: string;
  /** Null only for a thread on the note as a whole, placed at the note's start. */
  readonly anchor: CommentAnchor | null;
  readonly quote: string;
  readonly scope?: ThreadScope;
  /** A thread on an item's file (`scope: 'item'`, PEN-297 T8): its anchor is in that file. */
  readonly place?: ItemPlace;
  /** Where it is; worked out from the anchor when absent (T52 item 5). */
  readonly context?: AnchorContext;
  readonly author: CommentAuthor;
  readonly at: number;
  /** The first comment. */
  readonly comment: { readonly id: string; readonly body: string };
  readonly target?: CommentTarget;
}

/**
 * Starts a thread with its first comment, in one transaction. A thread on a passage or a point
 * keeps where it is (`context`, T52 item 5): the text around it, its headings and its block.
 */
export function createThread(doc: Y.Doc, thread: NewThread, origin: unknown = null): void {
  const note = thread.scope === 'note';
  const item = thread.scope === 'item' && thread.place !== undefined;
  const anchor = thread.anchor ?? (note ? anchorAtStart(doc) : null);
  // An element found only in the rendered page has no place in the source: its selector is.
  if (!anchor && !note && !thread.place?.element) {
    throw new Error('A thread on a passage needs its anchor');
  }
  const context = note || item ? null : (thread.context ?? anchorContext(doc, anchor));
  doc.transact(() => {
    const node = new Y.Node();
    doc.get(NOTE_COMMENTS).setAttr(thread.id, node);
    node.setAttr(
      'anchor',
      anchor ? { from: { ...anchor.from }, to: anchor.to ? { ...anchor.to } : null } : null,
    );
    node.setAttr('quote', note ? '' : keptQuote(thread.quote));
    if (note) node.setAttr('scope', 'note');
    if (item && thread.place) {
      node.setAttr('scope', 'item');
      node.setAttr('place', {
        file: thread.place.file,
        ...(thread.place.element ? { element: { ...thread.place.element } } : {}),
      });
    }
    if (context) node.setAttr('context', copyContext(context));
    node.setAttr('status', 'open');
    node.setAttr('created', thread.at);
    node.setAttr('author', { ...thread.author });
    if (thread.target) node.setAttr('target', { ...thread.target });
    node.push([
      writeComment({
        id: thread.comment.id,
        author: thread.author,
        body: thread.comment.body,
        at: thread.at,
      }),
    ]);
  }, origin);
}

/** What a thread copied to another notebook leaves behind: whom it was sent to there. */
const SENT = new Set(['target', 'delivery']);

/** Puts a copy of a thread's node, its comments with it, in `doc` at `anchor` (null: it has lost its place). */
export function cloneThread(
  doc: Y.Doc,
  id: string,
  from: Y.Node,
  anchor: CommentAnchor | null,
): void {
  const node = new Y.Node();
  doc.get(NOTE_COMMENTS).setAttr(id, node);
  const plain = (value: unknown): unknown => JSON.parse(JSON.stringify(value ?? null));
  for (const [name, value] of from.attrEntries()) {
    if (String(name) !== 'anchor' && !SENT.has(String(name))) {
      node.setAttr(String(name), plain(value));
    }
  }
  node.setAttr('anchor', plain(anchor));
  const comments = from.toArray().filter((child): child is Y.Node => child instanceof Y.Node);
  node.push(
    comments.map((comment) => {
      const copy = new Y.Node();
      for (const [name, value] of comment.attrEntries()) copy.setAttr(String(name), plain(value));
      return copy;
    }),
  );
}

/** A thread on the note as a whole (T52 item 5): no passage, listed first. */
export function createNoteThread(
  doc: Y.Doc,
  thread: Omit<NewThread, 'anchor' | 'quote' | 'scope' | 'context'>,
  origin: unknown = null,
): void {
  createThread(doc, { ...thread, anchor: null, quote: '', scope: 'note' }, origin);
}

/**
 * Whether a thread is on the note as a whole: made so (`scope`), or, from before T52, a point
 * with no quote (what create_comment_thread without a quote made, "On the note as a whole").
 * One on an element of a page that only its selector finds has no quote either (PEN-297).
 */
export function isNoteThread(thread: Pick<ThreadData, 'scope' | 'quote' | 'anchor'>): boolean {
  if (thread.scope === 'item') return false;
  return thread.scope === 'note' || (thread.quote === '' && thread.anchor?.to == null);
}

const copyContext = (context: AnchorContext) => ({
  prefix: context.prefix,
  suffix: context.suffix,
  headings: [...context.headings],
  block: { ordinal: context.block.ordinal, text: context.block.text },
});

/** Adds a reply at the end of a thread; false when the thread is gone. */
export function addComment(
  doc: Y.Doc,
  threadId: string,
  comment: CommentData,
  origin: unknown = null,
): boolean {
  const node = threadNode(doc, threadId);
  if (!node) return false;
  doc.transact(() => node.push([writeComment(comment)]), origin);
  return true;
}

function commentIndex(node: Y.Node, commentId: string): number {
  return node
    .toArray()
    .findIndex((child) => child instanceof Y.Node && child.getAttr('id') === commentId);
}

/** Changes a comment's text, marking it edited; false when it is gone or unchanged. */
export function editComment(
  doc: Y.Doc,
  threadId: string,
  commentId: string,
  body: string,
  at: number,
  origin: unknown = null,
): boolean {
  const node = threadNode(doc, threadId);
  const index = node ? commentIndex(node, commentId) : -1;
  if (!node || index < 0) return false;
  const comment = node.get(index) as Y.Node;
  if (comment.getAttr('body') === body || comment.getAttr('removed') === true) return false;
  doc.transact(() => {
    comment.setAttr('body', body);
    comment.setAttr('edited', at);
  }, origin);
  return true;
}

/**
 * Deletes one comment (an agent's, which Ryan undoes, A779, or his own). The thread's first
 * comment is only marked removed (A784): its text goes, the thread and its replies stay, so one
 * click never takes anyone's replies; `deleteThread` deletes a thread. False when nothing changed.
 */
export function deleteComment(
  doc: Y.Doc,
  threadId: string,
  commentId: string,
  origin: unknown = null,
): boolean {
  const node = threadNode(doc, threadId);
  const index = node ? commentIndex(node, commentId) : -1;
  if (!node || index < 0) return false;
  if (index === 0) {
    const first = node.get(0) as Y.Node;
    if (first.getAttr('removed') === true) return false;
    doc.transact(() => {
      first.setAttr('removed', true);
      first.setAttr('body', '');
    }, origin);
    return true;
  }
  doc.transact(() => node.delete(index, 1), origin);
  return true;
}

export function deleteThread(doc: Y.Doc, threadId: string, origin: unknown = null): boolean {
  if (!threadNode(doc, threadId)) return false;
  doc.transact(() => doc.get(NOTE_COMMENTS).deleteAttr(threadId), origin);
  return true;
}

/** Resolves or reopens a thread (A777: resolved threads are kept for good). False: no change. */
export function setThreadStatus(
  doc: Y.Doc,
  threadId: string,
  status: ThreadStatus,
  by: CommentAuthor,
  at: number,
  origin: unknown = null,
): boolean {
  const node = threadNode(doc, threadId);
  if (!node) return false;
  const current = node.getAttr('status') === 'resolved' ? 'resolved' : 'open';
  if (current === status) return false;
  doc.transact(() => {
    node.setAttr('status', status);
    if (status === 'resolved') {
      node.setAttr('resolvedAt', at);
      node.setAttr('resolvedBy', { ...by });
    } else {
      if (node.hasAttr('resolvedAt')) node.deleteAttr('resolvedAt');
      if (node.hasAttr('resolvedBy')) node.deleteAttr('resolvedBy');
    }
  }, origin);
  return true;
}

/** Sends the thread to an agent session, or stops sending it (null). False: no change. */
export function setThreadTarget(
  doc: Y.Doc,
  threadId: string,
  target: CommentTarget | null,
  origin: unknown = null,
): boolean {
  const node = threadNode(doc, threadId);
  if (!node) return false;
  const current = targetOf(node.getAttr('target'));
  if (
    (current === null && target === null) ||
    (current && target && current.writer === target.writer && current.session === target.session)
  ) {
    return false;
  }
  doc.transact(() => {
    if (target) node.setAttr('target', { ...target });
    else node.deleteAttr('target');
    if (node.hasAttr('delivery')) node.deleteAttr('delivery');
  }, origin);
  return true;
}

/**
 * Moves a thread's anchor (A771): an editor re-anchors the threads in a block it moved, as Yjs
 * has no move (a moved block is a copy, and anchors in the original would be orphaned).
 */
export function setThreadAnchor(
  doc: Y.Doc,
  threadId: string,
  anchor: CommentAnchor,
  origin: unknown = null,
): boolean {
  const node = threadNode(doc, threadId);
  if (!node) return false;
  doc.transact(
    () =>
      node.setAttr('anchor', { from: { ...anchor.from }, to: anchor.to ? { ...anchor.to } : null }),
    origin,
  );
  return true;
}

/** Records where delivery stands (the app writes waiting and failed, the agent's clone the rest; A1061). */
export function setThreadDelivery(
  doc: Y.Doc,
  threadId: string,
  delivery: CommentDelivery,
  origin: unknown = null,
): boolean {
  const node = threadNode(doc, threadId);
  if (!node) return false;
  const current = deliveryOf(node.getAttr('delivery'));
  if (
    current &&
    current.state === delivery.state &&
    current.commentId === delivery.commentId &&
    current.session === delivery.session &&
    current.reason === delivery.reason
  ) {
    return false;
  }
  doc.transact(() => node.setAttr('delivery', { ...delivery }), origin);
  return true;
}

/** Ryan's newest comment in a thread, the one a delivery is for (A1061); null for none. */
export function newestOwnComment(thread: ThreadData): string | null {
  for (let at = thread.comments.length - 1; at >= 0; at--) {
    const comment = thread.comments[at]!;
    if (comment.author.kind === 'device' && !comment.removed) return comment.id;
  }
  return null;
}

/**
 * The thread waits for `session` to get Ryan's newest comment (A1061): written at Send to, and
 * for each comment he adds to a sent thread. False when nothing changed: he has no comment in the
 * thread, or the delivery already stands for that comment and session (Send to the same session
 * again). A failed one (`gone`) is written again.
 */
export function markWaiting(doc: Y.Doc, threadId: string, session: string, at: number): boolean {
  const thread = readThread(doc, threadId);
  const commentId = thread ? newestOwnComment(thread) : null;
  if (!thread || !commentId) return false;
  const current = thread.delivery;
  if (
    current &&
    current.state !== 'failed' &&
    current.commentId === commentId &&
    current.session === session
  ) {
    return false;
  }
  return setThreadDelivery(doc, threadId, { state: 'waiting', commentId, session, at });
}

// --- comment-only changes (A770) ---

/** Whether `type` is the comments root or inside it. */
function withinComments(type: Y.Node, root: Y.Node): boolean {
  for (let node: Y.Node | null = type; node; node = node.parent) {
    if (node === root) return true;
  }
  return false;
}

/**
 * Whether a transaction changed the comments and nothing else (A770): such a change is not an
 * edit, so it marks nothing changed (no `updated`, version, index, mirror commit or Recent).
 * False for a transaction that changed nothing.
 */
export function touchesOnlyComments(doc: Y.Doc, transaction: Y.Transaction): boolean {
  if (transaction.changed.size === 0) return false;
  const root = doc.get(NOTE_COMMENTS);
  for (const type of transaction.changed.keys()) {
    if (!withinComments(type as Y.Node, root)) return false;
  }
  return true;
}
