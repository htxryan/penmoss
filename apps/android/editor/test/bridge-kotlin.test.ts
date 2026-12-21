/**
 * Drift guard + generator for the Kotlin Android WebView bridge models and codecs (PEN-414 / T12).
 *
 * One declarative schema (`apps/android/editor/src/bridge-schema/`) drives both the TypeScript
 * runtime parser (`codec.ts`) and the generated Kotlin sealed-interface models and codecs in
 * `apps/android/bridge/src/main/kotlin/app/penmoss/engine/bridge/`.
 *
 * After changing the schema, regenerate the Kotlin files with:
 * `PENMOSS_WRITE_CONTRACTS=1 pnpm --filter @penmoss/android-editor exec vitest run test/bridge-kotlin.test.ts`
 */
import { resolve } from 'node:path';
import { generated } from '@penmoss/core/node/kotlin-source';
import { describe, expect, it } from 'vitest';
import { generateBridgeKotlinFiles } from './bridge-kotlin-gen';

const BRIDGE_DIR = resolve(
  import.meta.dirname,
  '../../bridge/src/main/kotlin/app/penmoss/engine/bridge',
);

describe('generated Kotlin bridge protocols', () => {
  const files = generateBridgeKotlinFiles();

  for (const [filename, expected] of Object.entries(files)) {
    it(`${filename} matches the declarative bridge schema`, () => {
      const fullPath = resolve(BRIDGE_DIR, filename);
      expect(generated(fullPath, expected)).toBe(expected);
    });
  }
});
