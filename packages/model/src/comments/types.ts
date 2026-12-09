/** The shapes of comment threads and their limits (T48, A770). */

export const NOTE_COMMENTS = 'comments';

/** The longest comment body kept, in UTF-16 code units (about 20 KB of English). */
export const MAX_COMMENT_CHARS = 20_000;
/** The longest quote kept with a thread; longer selections keep their start and an ellipsis. */
export const MAX_QUOTE_CHARS = 2_000;
/** At most this many threads in one note, and comments in one thread (a note's size stays bounded). */
export const MAX_THREADS = 500;
export const MAX_COMMENTS_PER_THREAD = 200;

export type ThreadStatus = 'open' | 'resolved';

/** Who wrote a comment: the writer's actor (A3), as the apps label edits. */
export interface CommentAuthor {
  readonly id: string;
  readonly kind: 'device' | 'agent';
  readonly label: string;
}

/** A Yjs relative position as `Y.relativePositionToJSON` writes it. */
export interface RelativePositionJson {
  readonly type?: { readonly client: number; readonly clock: number };
  readonly tname?: string;
  readonly item?: { readonly client: number; readonly clock: number };
  readonly assoc?: number;
}

/** A point (`to` null) or a range, in the body. */
export interface CommentAnchor {
  readonly from: RelativePositionJson;
  readonly to: RelativePositionJson | null;
}

/**
 * The agent session a thread is sent to (A774, A1060): the agent clone's writer and one of its
 * channel sessions (`sessionKey(writer, name)` in `agent-sessions`).
 */
export interface CommentTarget {
  readonly writer: string;
  readonly session: string;
  /** What the picker showed, so every device can say "waiting for …" without asking. */
  readonly label: string;
}

/**
 * Where delivery of a thread's newest comment to its target stands (A774). `failed`: it will not
 * be delivered, and `reason` says why (A785).
 */
export type DeliveryState = 'waiting' | 'sent' | 'seen' | 'replied' | 'failed';

/**
 * Why a delivery failed: the session has not been seen for GONE_MS (`gone`, A1062). `scope` and
 * `revoked` were the server's (a token's folder scope, a revoked token) and are only read.
 */
type DeliveryFailure = 'gone' | 'scope' | 'revoked';

export interface CommentDelivery {
  readonly state: DeliveryState;
  readonly commentId: string;
  readonly session: string;
  readonly at: number;
  readonly reason?: DeliveryFailure;
}

export interface CommentData {
  readonly id: string;
  readonly author: CommentAuthor;
  /** Markdown. */
  readonly body: string;
  /** Epoch ms, the writer's clock. */
  readonly at: number;
  readonly edited?: number;
  /**
   * The thread's first comment, removed (A784): its text is gone, its replies stay. A thread's
   * first comment is never deleted on its own; deleting the thread is its own action.
   */
  readonly removed?: true;
}

/**
 * What a thread's place looked like when it was made (T52 item 5): for an agent to understand
 * where it is, and for finding it again by its text when its anchor is lost (`locateThreads`).
 */
export interface AnchorContext {
  /** Up to `CONTEXT_CHARS` of the note's visible text just before the passage (or point). */
  readonly prefix: string;
  /** And just after it. */
  readonly suffix: string;
  /** The headings it sits under, outermost first (`## Plans` under `# Garden`: both). */
  readonly headings: readonly string[];
  /** Its block of text: which one it is in the note (1st, 2nd…), and the start of its text. */
  readonly block: { readonly ordinal: number; readonly text: string };
}

/**
 * `note`: a thread on the note as a whole (T52 item 5), with no passage. Its anchor is a point
 * at the note's start, so apps from before T52 show it as before; those apps list it among the
 * others, and these first.
 */
export type ThreadScope = 'note' | 'item';

/**
 * Where a thread on a plug-in item's file is (PEN-297 T8, `scope: 'item'`): the file, and for a
 * thread on an element of the page it renders, the element's CSS selector and its text when
 * picked (P8). Its `anchor` is in the file's text: the lines it is on, or the element's tag.
 */
export interface ItemPlace {
  readonly file: string;
  readonly element?: { readonly selector: string; readonly text: string };
}

export interface ThreadData {
  readonly id: string;
  readonly anchor: CommentAnchor | null;
  readonly quote: string;
  readonly scope?: ThreadScope;
  /** A thread on an item's file: which, and the element (`scope: 'item'`). */
  readonly place?: ItemPlace;
  /** Where it was when it was made (threads from before T52 have none). */
  readonly context?: AnchorContext;
  readonly status: ThreadStatus;
  readonly created: number;
  readonly author: CommentAuthor;
  readonly target?: CommentTarget;
  readonly delivery?: CommentDelivery;
  readonly resolvedAt?: number;
  readonly resolvedBy?: CommentAuthor;
  readonly comments: readonly CommentData[];
}
