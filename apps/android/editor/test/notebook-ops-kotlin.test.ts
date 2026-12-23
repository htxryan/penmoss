/**
 * Every notebook RPC operation the Android engine page answers, generated as Kotlin
 * (`apps/android/notebook-api/.../NotebookOps.kt`) from `src/git/rpc/ops.ts` (A1736, PEN-413, A1986).
 *
 * After changing `NOTEBOOK_OPS`, write it again:
 * `PENMOSS_WRITE_CONTRACTS=1 pnpm --filter @penmoss/android-editor exec vitest run test/notebook-ops-kotlin.test.ts`.
 */
import { resolve } from 'node:path';
import { generated, kotlinFile, kotlinString } from '@penmoss/core/node/kotlin-source';
import { describe, expect, it } from 'vitest';
import { NOTEBOOK_OPS } from '../src/git/rpc/ops';

const KOTLIN = resolve(
  import.meta.dirname,
  '../../notebook-api/src/main/kotlin/app/penmoss/engine/api/NotebookOps.kt',
);

const INDENT = '    ';

/** `moveBaseCard` -> `MOVE_BASE_CARD`. */
const constName = (op: string) => op.replace(/([A-Z])/g, '_$1').toUpperCase();

function kotlin(): string {
  const ops = Object.keys(NOTEBOOK_OPS);
  const constants = ops.map((op) => `${INDENT}const val ${constName(op)} = ${kotlinString(op)}`);
  const allEntries = ops.map((op) => `${INDENT}${INDENT}${constName(op)},`);
  return kotlinFile({
    pkg: 'app.penmoss.engine.api',
    writer: { package: '@penmoss/android-editor', test: 'test/notebook-ops-kotlin.test.ts' },
    about: [
      'Every notebook RPC operation the Android engine page answers:',
      '`apps/android/editor/src/git/rpc/ops.ts`.',
    ],
    declarations: [
      [
        'object NotebookOps {',
        ...constants,
        '',
        `${INDENT}val ALL: Set<String> = setOf(`,
        ...allEntries,
        `${INDENT})`,
        '}',
      ].join('\n'),
    ],
  });
}

describe('NotebookOps.kt (PEN-413)', () => {
  it('lists every operation in NOTEBOOK_OPS without drift', () => {
    const names = Object.keys(NOTEBOOK_OPS);
    expect(new Set(names).size).toBe(names.length);
    expect(names.length).toBe(101);
    generated(KOTLIN, kotlin());
  });
});
