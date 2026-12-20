/** Send feedback host contract (T49, T57). */

/** What filing feedback answered (core's `FeedbackAnswer`). */
export interface DesktopFeedbackAnswer {
  readonly status: number;
  readonly body:
    | { readonly issue: { readonly number: number; readonly url: string } }
    | { readonly error: { readonly code: string; readonly message: string } };
  readonly retryAfter?: number;
}
