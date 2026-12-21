/**
 * Comment-thread agent delivery status wording shared by the Mac/web app and Android
 * (A1061, A1062, A1079, A1989). Generated into Kotlin as `CommentDeliveryText.kt` by
 * `packages/core/test/comment-delivery-kotlin.test.ts`.
 */

export type CommentDeliveryState = 'waiting' | 'sent' | 'seen' | 'replied' | 'failed';
export type CommentDeliveryFailure = 'gone' | 'scope' | 'revoked';

/** Wording templates using `{label}` for the target session label. */
export const COMMENT_DELIVERY_TEMPLATES = {
  sending: 'Sending to {label}…',
  waiting: 'Waiting for {label}',
  sent: 'Sent to {label}',
  seen: 'Seen',
  replied: 'Replied',
  failedGone: 'Not sent: the session is gone',
  failedScope: 'Not sent: {label} can’t see this note',
  failedRevoked: 'Not sent: {label}’s token was revoked',
  failedOther: 'Not sent to {label}',
} as const;

const fill = (template: string, label: string): string => template.replace('{label}', label);

/** Formats a comment thread's delivery status line for its target session label. */
export function formatCommentDelivery(
  state: CommentDeliveryState | undefined,
  reason: CommentDeliveryFailure | undefined,
  label: string,
): string {
  switch (state) {
    case undefined:
      return fill(COMMENT_DELIVERY_TEMPLATES.sending, label);
    case 'waiting':
      return fill(COMMENT_DELIVERY_TEMPLATES.waiting, label);
    case 'sent':
      return fill(COMMENT_DELIVERY_TEMPLATES.sent, label);
    case 'seen':
      return COMMENT_DELIVERY_TEMPLATES.seen;
    case 'replied':
      return COMMENT_DELIVERY_TEMPLATES.replied;
    case 'failed':
      if (reason === 'gone') return COMMENT_DELIVERY_TEMPLATES.failedGone;
      if (reason === 'scope') return fill(COMMENT_DELIVERY_TEMPLATES.failedScope, label);
      if (reason === 'revoked') return fill(COMMENT_DELIVERY_TEMPLATES.failedRevoked, label);
      return fill(COMMENT_DELIVERY_TEMPLATES.failedOther, label);
  }
}
