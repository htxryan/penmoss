/**
 * The bridge messages for comment threads (T48, D40, A770–A784), beside `protocol.ts`: the page
 * owns the note's Yjs document and so its `comments` root; the app shows the Comments sheet
 * from what the page sends (`comments`) and asks the page for every change. Kotlin never reads
 * Yjs (A11), so a thread's anchor never leaves the page: the app sees its quote, its place in
 * the list, and whether it is orphaned.
 *
 * App → page:
 * - `commentDraft`: start a new thread on the selection the selection menu captured
 *   (`selection`), at the caret (`caret`), or on the note as a whole (`note`, T52 item 5: Add
 *   Note Comment); the page answers `commentDraft` with its quote.
 * - `commentCreate`: write the draft's thread with its first comment, sent to `target` or not.
 * - `commentReply`, `commentEdit`, `commentDelete` (a thread's first comment is only marked
 *   removed, its replies kept, A784), `commentDeleteThread` (the only way a thread goes), `commentStatus` (resolve, reopen), `commentTarget` (Send to…, or
 *   null to stop sending) and `commentActive` (highlight one thread, and scroll to it).
 * - `commentSessions` (T60, A1077): the agent sessions the notebook's WorkspaceDoc lists, each
 *   with its last-seen time, read from the engine page by the app when the note's comments are
 *   shown. The page fails each delivery still waiting for a session gone (A1062).
 *
 * Page → app:
 * - `comments`: every thread in document order, orphans last, with the open count and the
 *   active thread, whenever any of it changes (here or synced from elsewhere).
 * - `commentOpen`: a highlighted passage or a point's marker was tapped.
 * - `commentDraft`: the new thread's quote and kind, for the sheet's composer.
 * - `commentSent` (T60, A1078): a thread was sent to an agent session just now (Send to…, or
 *   Ryan's comment on a thread already sent), its update posted before this: the app syncs the
 *   notebook at once.
 *
 * A thread's `kind` is `range`, `point`, or `note` (T52 item 5): on the note as a whole, with no
 * passage, listed first and never orphaned.
 */

import { REGEX } from './bridge-schema/patterns';

/** A thread's or comment's id, as the server checks them (`COMMENT_ID`). */
export const COMMENT_ID = REGEX.COMMENT_ID;

export type DraftSource = 'selection' | 'caret' | 'note';

/** Where a thread is: on a passage, at a point, or on the note as a whole (T52 item 5). */
type ThreadKind = 'range' | 'point' | 'note';

type ThreadStatusWire = 'open' | 'resolved';

type DeliveryStateWire = 'waiting' | 'sent' | 'seen' | 'replied' | 'failed';

/**
 * Why a delivery failed: the session has not been seen for a week (`gone`, A1062). `scope` and
 * `revoked` were the server's (a token's folder, a revoked token) and are only read.
 */
type DeliveryFailureWire = 'gone' | 'scope' | 'revoked';

/** The agent session a thread is sent to (A1060): the agent's writer, the session, its label. */
interface TargetWire {
  readonly writer: string;
  readonly session: string;
  readonly label: string;
}

/** Who wrote a comment, as the sheet names them: a person's device, or an agent. */
export interface AuthorView {
  readonly kind: 'device' | 'agent';
  readonly label: string;
}

export interface CommentView {
  readonly id: string;
  readonly author: AuthorView;
  /** Markdown, shown as written. */
  readonly body: string;
  /** Epoch ms, the writer's clock. */
  readonly at: number;
  readonly edited?: number;
  /** The thread's first comment, removed (A784): its body is empty and the sheet says so. */
  readonly removed?: true;
}

/** A thread as the sheet lists it. */
export interface ThreadView {
  readonly id: string;
  readonly status: ThreadStatusWire;
  readonly quote: string;
  /** Its text was deleted, or its block is gone: listed last, with its quote. */
  readonly orphaned: boolean;
  /** On a passage, at a point, or on the note as a whole (T52 item 5). */
  readonly kind: ThreadKind;
  /**
   * Where a thread on a plugin item's file is (PEN-297 T8): “app.js, lines 2–5”, or
   * “Element: “Rain This Week””; the file alone when its lines were deleted.
   */
  readonly place?: string;
  readonly created: number;
  readonly author: AuthorView;
  readonly comments: readonly CommentView[];
  readonly target?: TargetWire;
  /** `reason` only with `failed`, when it is known why (`gone`, A1062). */
  readonly delivery?: {
    readonly state: DeliveryStateWire;
    readonly at: number;
    readonly reason?: DeliveryFailureWire;
  };
  readonly resolvedAt?: number;
  readonly resolvedBy?: AuthorView;
}

/** A session the WorkspaceDoc lists, as the gone check needs it (A1062, A1077). */
interface SessionSeenWire {
  readonly key: string;
  /** Epoch ms. */
  readonly lastSeen: number;
}

/** Messages about comments, from the app to the page. */
export type CommentToEditor =
  | {
      readonly v: 1;
      readonly type: 'commentDraft';
      readonly noteId: string;
      readonly from: DraftSource;
    }
  | {
      readonly v: 1;
      readonly type: 'commentCreate';
      readonly noteId: string;
      readonly body: string;
      readonly target: TargetWire | null;
    }
  | {
      readonly v: 1;
      readonly type: 'commentReply';
      readonly noteId: string;
      readonly threadId: string;
      readonly body: string;
    }
  | {
      readonly v: 1;
      readonly type: 'commentEdit';
      readonly noteId: string;
      readonly threadId: string;
      readonly commentId: string;
      readonly body: string;
    }
  | {
      readonly v: 1;
      readonly type: 'commentDelete';
      readonly noteId: string;
      readonly threadId: string;
      readonly commentId: string;
    }
  | {
      readonly v: 1;
      readonly type: 'commentDeleteThread';
      readonly noteId: string;
      readonly threadId: string;
    }
  | {
      readonly v: 1;
      readonly type: 'commentStatus';
      readonly noteId: string;
      readonly threadId: string;
      readonly status: ThreadStatusWire;
    }
  | {
      readonly v: 1;
      readonly type: 'commentTarget';
      readonly noteId: string;
      readonly threadId: string;
      readonly target: TargetWire | null;
    }
  | {
      readonly v: 1;
      readonly type: 'commentActive';
      readonly noteId: string;
      readonly threadId: string | null;
      /** Scroll its passage into view too. */
      readonly reveal: boolean;
    }
  | {
      readonly v: 1;
      readonly type: 'commentSessions';
      readonly noteId: string;
      readonly sessions: readonly SessionSeenWire[];
    };

/** Messages about comments, from the page to the app. */
export type CommentFromEditor =
  | {
      readonly v: 1;
      readonly type: 'comments';
      readonly noteId: string;
      /** How many threads are open (the ⋮ menu's count). */
      readonly open: number;
      readonly active: string | null;
      readonly threads: readonly ThreadView[];
    }
  | {
      readonly v: 1;
      readonly type: 'commentOpen';
      readonly noteId: string;
      readonly threadId: string;
    }
  | {
      readonly v: 1;
      readonly type: 'commentDraft';
      readonly noteId: string;
      readonly quote: string;
      readonly kind: ThreadKind;
      /** On lines or an element of a plugin item's file: where (PEN-297 T8). */
      readonly place?: string;
    }
  | {
      readonly v: 1;
      readonly type: 'commentSent';
      readonly noteId: string;
      readonly threadId: string;
    };
