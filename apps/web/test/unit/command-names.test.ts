/**
 * Analytics' catalogue lists the command registry's ids from a generated file, like
 * `tool-names.gen.ts` (PEN-404), so a new command is catalogued by running this with
 * PENMOSS_WRITE_CONTRACTS=1 rather than typing its id twice.
 */
import { readFileSync } from 'node:fs';
import { writeContract } from '@penmoss/test-kit/contracts';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { SHIPPED } from '@penmoss/plugins';
import { COMMANDS } from '../../src/commands/definitions';

const GENERATED = fileURLToPath(
  new URL('../../../../packages/analytics/src/catalogue/command-names.gen.ts', import.meta.url),
);

/** Non-registry / retired command ids kept because the catalogue only grows. */
const EXTRA_COMMAND_NAMES: readonly string[] = [
  // Another maker's plugin's command is recorded as plugin.command, never by its id (P9, A1811).
  'plugin.command',
  // Time Machine was removed in PEN-190; kept because the catalogue only grows.
  'app.timeMachine',
];

/** Built-in plugin insert commands declared in shipped manifests (A1960 / PEN-410). */
const SHIPPED_INSERT_COMMANDS: readonly string[] = SHIPPED.flatMap((manifest) => [
  ...manifest.codeBlocks.flatMap((block) => (block.insert?.command ? [block.insert.command] : [])),
  ...manifest.blocks.flatMap((block) => (block.insert.command ? [block.insert.command] : [])),
]);

function generated(): string {
  const names = new Set([
    ...COMMANDS.map((command) => command.id),
    ...SHIPPED_INSERT_COMMANDS,
    ...EXTRA_COMMAND_NAMES,
  ]);
  return [
    '// Written by apps/web/test/unit/command-names.test.ts from the command registry. After',
    '// adding a command: PENMOSS_WRITE_CONTRACTS=1 pnpm --filter @penmoss/web exec vitest run test/unit/command-names.test.ts',
    '',
    '/** The command registry’s ids, plus retired/plugin command names. */',
    'export const COMMAND_NAMES: readonly string[] = [',
    ...[...names].map((name) => `  '${name}',`),
    '];',
    '',
  ].join('\n');
}

describe('the analytics catalogue’s command names', () => {
  it('are generated from the command registry', () => {
    const want = generated();
    writeContract(GENERATED, want);
    expect(readFileSync(GENERATED, 'utf8')).toBe(want);
  });
});
