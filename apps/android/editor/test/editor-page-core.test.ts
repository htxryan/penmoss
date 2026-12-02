/**
 * The editor and graph pages' numbers the app must agree with, generated as Kotlin (A1736,
 * PEN-222): the longest tag either side sends (A361) and the depths a local graph offers (LK8).
 * `apps/android/engine-bridge/…/EditorPageCore.kt` is written from `src/protocol.ts` and
 * `src/graph-protocol.ts`, so the page and the app cannot disagree.
 *
 * After changing either, write it again:
 * `PENMOSS_WRITE_CONTRACTS=1 pnpm --filter @penmoss/android-editor exec vitest run test/editor-page-core.test.ts`.
 */
import { resolve } from 'node:path';
import { generated, kotlinFile, kotlinLiteral } from '@penmoss/core/node/kotlin-source';
import { describe, expect, it } from 'vitest';
import { GRAPH_DEPTHS } from '../src/graph-protocol';
import { MAX_TAG_CHARS } from '../src/protocol';

const KOTLIN = resolve(
  import.meta.dirname,
  '../../engine-bridge/src/main/kotlin/app/penmoss/engine/bridge/EditorPageCore.kt',
);

const INDENT = '    ';

function kotlin(): string {
  return kotlinFile({
    pkg: 'app.penmoss.engine.bridge',
    writer: { package: '@penmoss/android-editor', test: 'test/editor-page-core.test.ts' },
    about: [
      'The editor and graph pages’ numbers, as the pages keep them: `apps/android/editor/src/`.',
    ],
    declarations: [
      [
        'internal object EditorPageCore {',
        `${INDENT}/** The longest tag either side sends (A361). */`,
        `${INDENT}const val MAX_TAG_CHARS = ${MAX_TAG_CHARS}`,
        '',
        `${INDENT}/** The depths a local graph offers on the phone (LK8). */`,
        `${INDENT}val GRAPH_DEPTHS: List<Int> = ${kotlinLiteral([...GRAPH_DEPTHS], INDENT)}`,
        '}',
      ].join('\n'),
    ],
  });
}

describe('EditorPageCore.kt', () => {
  it('is the pages’ numbers', () => {
    const text = kotlin();
    expect(generated(KOTLIN, text)).toBe(text);
  });
});
