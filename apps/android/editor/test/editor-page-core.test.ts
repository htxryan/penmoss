/**
 * The editor and graph pages' numbers and names the app must agree with, generated as Kotlin
 * (A1736, PEN-222): the longest tag either side sends (A361), the depths a local graph offers
 * (LK8), and the bridge's enums (the formatting bar's commands, period kinds, content states and
 * copy failures), which the app's `BridgeProtocol` reads and writes by the page's names.
 * `apps/android/engine-bridge/…/EditorPageCore.kt` is written from `src/protocol.ts` and
 * `src/graph-protocol.ts`, so the page and the app cannot disagree.
 *
 * After changing either, write it again:
 * `PENMOSS_WRITE_CONTRACTS=1 pnpm --filter @penmoss/android-editor exec vitest run test/editor-page-core.test.ts`.
 */
import { resolve } from 'node:path';
import {
  generated,
  kotlinFile,
  kotlinLiteral,
  kotlinString,
} from '@penmoss/core/node/kotlin-source';
import { describe, expect, it } from 'vitest';
import { GRAPH_DEPTHS } from '../src/graph-protocol';
import {
  CONTENT_STATES,
  COPY_FAILURES,
  FORMAT_COMMANDS,
  MAX_TAG_CHARS,
  PERIOD_KINDS,
} from '../src/protocol';

const KOTLIN = resolve(
  import.meta.dirname,
  '../../engine-bridge/src/main/kotlin/app/penmoss/engine/bridge/EditorPageCore.kt',
);

const INDENT = '    ';

/** A wire name as a Kotlin enum entry: `bulletList` is `BULLET_LIST`, `heading1` `HEADING1`. */
const entry = (wire: string) => wire.replace(/([A-Z])/g, '_$1').toUpperCase();

/** An enum of the page's names, each entry carrying its wire name, with `of(wire)`. */
function wireEnum(doc: string, name: string, wires: readonly string[]): string {
  return [
    `/** ${doc} */`,
    `enum class ${name}(val wire: String) {`,
    ...wires.map((wire) => `${INDENT}${entry(wire)}(${kotlinString(wire)}),`),
    `${INDENT};`,
    '',
    `${INDENT}companion object {`,
    `${INDENT}${INDENT}fun of(wire: String?): ${name}? = entries.firstOrNull { it.wire == wire }`,
    `${INDENT}}`,
    '}',
  ].join('\n');
}

function kotlin(): string {
  return kotlinFile({
    pkg: 'app.penmoss.engine.bridge',
    writer: { package: '@penmoss/android-editor', test: 'test/editor-page-core.test.ts' },
    about: [
      'The editor and graph pages’ numbers and the bridge’s names, as the pages keep them:',
      '`apps/android/editor/src/`.',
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
      wireEnum(
        'What the native formatting bar can ask the page for (A301); `link` carries the address.',
        'FormatCommand',
        FORMAT_COMMANDS,
      ),
      wireEnum(
        'A daily or weekly note’s kind (T40 P5), as the page resolves and answers it.',
        'PeriodKind',
        PERIOD_KINDS,
      ),
      wireEnum(
        'What the app has of a note the page asked for (T40 P7, A470): it, not it, or too much to read.',
        'ContentState',
        CONTENT_STATES,
      ),
      wireEnum(
        'Why the page made no copy of edits kept apart (A309): they build on something not sent, their bytes can’t be read, or they change nothing.',
        'CopyFailure',
        COPY_FAILURES,
      ),
    ],
  });
}

describe('EditorPageCore.kt', () => {
  it('is the pages’ numbers and the bridge’s names', () => {
    const text = kotlin();
    expect(generated(KOTLIN, text)).toBe(text);
  });
});
