/**
 * Comment-thread agent delivery status wording generated as Kotlin for Android
 * (A1061, A1062, A1079, A1989): `apps/android/shared-rules/src/main/kotlin/app/penmoss/engine/notes/CommentDeliveryText.kt`.
 *
 * After changing any template, write it again:
 * `PENMOSS_WRITE_CONTRACTS=1 pnpm --filter @penmoss/core exec vitest run test/comment-delivery-kotlin.test.ts`.
 */
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { generated, kotlinFile, kotlinString } from '../src/node/kotlin-source';
import { COMMENT_DELIVERY_TEMPLATES, formatCommentDelivery } from '../src/ui-data/comment-delivery';

const KOTLIN = resolve(
  import.meta.dirname,
  '../../../apps/android/shared-rules/src/main/kotlin/app/penmoss/engine/notes/CommentDeliveryText.kt',
);
const INDENT = '    ';

function kotlin(): string {
  const t = COMMENT_DELIVERY_TEMPLATES;
  const members = [
    `${INDENT}const val SENDING = ${kotlinString(t.sending)}`,
    `${INDENT}const val WAITING = ${kotlinString(t.waiting)}`,
    `${INDENT}const val SENT = ${kotlinString(t.sent)}`,
    `${INDENT}const val SEEN = ${kotlinString(t.seen)}`,
    `${INDENT}const val REPLIED = ${kotlinString(t.replied)}`,
    `${INDENT}const val FAILED_GONE = ${kotlinString(t.failedGone)}`,
    `${INDENT}const val FAILED_SCOPE = ${kotlinString(t.failedScope)}`,
    `${INDENT}const val FAILED_REVOKED = ${kotlinString(t.failedRevoked)}`,
    `${INDENT}const val FAILED_OTHER = ${kotlinString(t.failedOther)}`,
    '',
    `${INDENT}private fun fill(template: String, label: String): String = template.replace("{label}", label)`,
    '',
    `${INDENT}/** Formats a thread's delivery status line in the Mac's words (A1061, A1062). */`,
    `${INDENT}fun format(state: String?, reason: String?, label: String): String = when (state) {`,
    `${INDENT}${INDENT}null -> fill(SENDING, label)`,
    `${INDENT}${INDENT}"waiting" -> fill(WAITING, label)`,
    `${INDENT}${INDENT}"sent" -> fill(SENT, label)`,
    `${INDENT}${INDENT}"seen" -> SEEN`,
    `${INDENT}${INDENT}"replied" -> REPLIED`,
    `${INDENT}${INDENT}"failed" -> when (reason) {`,
    `${INDENT}${INDENT}${INDENT}"gone" -> FAILED_GONE`,
    `${INDENT}${INDENT}${INDENT}"scope" -> fill(FAILED_SCOPE, label)`,
    `${INDENT}${INDENT}${INDENT}"revoked" -> fill(FAILED_REVOKED, label)`,
    `${INDENT}${INDENT}${INDENT}else -> fill(FAILED_OTHER, label)`,
    `${INDENT}${INDENT}}`,
    `${INDENT}${INDENT}else -> fill(FAILED_OTHER, label)`,
    `${INDENT}}`,
  ];

  return kotlinFile({
    pkg: 'app.penmoss.engine.notes',
    writer: { package: '@penmoss/core', test: 'test/comment-delivery-kotlin.test.ts' },
    about: [
      'Comment-thread agent delivery status wording (A1061, A1062, A1989): `packages/core/src/ui-data/comment-delivery.ts`.',
    ],
    declarations: [['object CommentDeliveryText {', members.join('\n'), '}'].join('\n')],
  });
}

describe('CommentDeliveryText.kt', () => {
  it('formats every delivery state and failure reason', () => {
    expect(formatCommentDelivery(undefined, undefined, 'Claude')).toBe('Sending to Claude…');
    expect(formatCommentDelivery('waiting', undefined, 'Claude')).toBe('Waiting for Claude');
    expect(formatCommentDelivery('sent', undefined, 'Claude')).toBe('Sent to Claude');
    expect(formatCommentDelivery('seen', undefined, 'Claude')).toBe('Seen');
    expect(formatCommentDelivery('replied', undefined, 'Claude')).toBe('Replied');
    expect(formatCommentDelivery('failed', 'gone', 'Claude')).toBe('Not sent: the session is gone');
    expect(formatCommentDelivery('failed', 'scope', 'Claude')).toBe(
      'Not sent: Claude can’t see this note',
    );
    expect(formatCommentDelivery('failed', 'revoked', 'Claude')).toBe(
      'Not sent: Claude’s token was revoked',
    );
    expect(formatCommentDelivery('failed', undefined, 'Claude')).toBe('Not sent to Claude');
  });

  it('is core’s comment delivery copy', () => {
    const text = kotlin();
    expect(generated(KOTLIN, text)).toBe(text);
  });
});
