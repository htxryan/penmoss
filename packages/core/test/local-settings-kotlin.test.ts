/**
 * The settings each device keeps alone (A1626), generated as Kotlin for Android (A1736, A1741):
 * `LocalSettingsCore.kt` holds `LOCAL_SETTING_KEYS` and `LOCAL_SETTING_PREFIXES` from
 * `src/settings.ts`, which the phone's `LocalSettings` reads, so the phone keeps alone exactly
 * what the Mac does.
 *
 * After changing them, write it again:
 * `PENMOSS_WRITE_CONTRACTS=1 pnpm --filter @penmoss/core exec vitest run test/local-settings-kotlin.test.ts`.
 */
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { generated, kotlinFile, kotlinLiteral } from '../src/node/kotlin-source';
import { LOCAL_SETTING_KEYS, LOCAL_SETTING_PREFIXES } from '../src/settings/settings';

const KOTLIN = resolve(
  import.meta.dirname,
  '../../../apps/android/engine-bridge/src/main/kotlin/app/penmoss/engine/settings/LocalSettingsCore.kt',
);
const INDENT = '    ';

function kotlin(): string {
  return kotlinFile({
    pkg: 'app.penmoss.engine.settings',
    writer: { package: '@penmoss/core', test: 'test/local-settings-kotlin.test.ts' },
    about: [
      'The settings each device keeps alone (A1626), as core lists them: `packages/core/src/settings.ts`.',
    ],
    declarations: [
      [
        'internal object LocalSettingsCore {',
        `${INDENT}/** The keys, by name. */`,
        `${INDENT}val KEYS: List<String> = ${kotlinLiteral([...LOCAL_SETTING_KEYS], INDENT)}`,
        '',
        `${INDENT}/** The keys, by prefix. */`,
        `${INDENT}val PREFIXES: List<String> = ${kotlinLiteral([...LOCAL_SETTING_PREFIXES], INDENT)}`,
        '}',
      ].join('\n'),
    ],
  });
}

describe('LocalSettingsCore.kt', () => {
  it('is core’s local settings', () => {
    const text = kotlin();
    expect(generated(KOTLIN, text)).toBe(text);
  });
});
