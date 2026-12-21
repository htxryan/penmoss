/**
 * Analytics' catalogue lists the CLI's command and flag names from a generated file, like
 * `tool-names.gen.ts` (PEN-404), so a new CLI command or flag is catalogued by running this with
 * PENMOSS_WRITE_CONTRACTS=1 rather than typing its name twice.
 */
import { readFileSync } from 'node:fs';
import { writeContract } from '@penmoss/test-kit/contracts';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { COMMANDS, GLOBAL_FLAGS, NOTEBOOK_COMMANDS, NOTEBOOK_FLAGS } from '../src/main';

const GENERATED = fileURLToPath(
  new URL('../../analytics/src/catalogue/cli-names.gen.ts', import.meta.url),
);

/** Non-table / retired CLI names kept because the catalogue only grows. */
const EXTRA_CLI_NAMES: readonly string[] = [
  'help',
  'version',
  // Historically catalogued; kept because the catalogue only grows.
  'text',
  'unchecked',
];

function generated(): string {
  const names = new Set([...COMMANDS.map((command) => command.name), ...EXTRA_CLI_NAMES]);
  const flags = [
    ...new Set(
      COMMANDS.flatMap((command) => [
        ...command.flags,
        ...(NOTEBOOK_COMMANDS.has(command.name) ? NOTEBOOK_FLAGS : []),
        ...GLOBAL_FLAGS,
      ]).map((flag) => flag.name),
    ),
  ].sort();

  return [
    '// Written by packages/cli/test/cli-names.test.ts from the CLI’s command definitions. After',
    '// adding a command or flag: PENMOSS_WRITE_CONTRACTS=1 pnpm --filter @penmoss/cli exec vitest run test/cli-names.test.ts',
    '',
    '/** The CLI’s commands (COMMANDS in packages/cli/src/main.ts), plus help, version and retired names. */',
    'export const CLI_NAMES: readonly string[] = [',
    ...[...names].map((name) => `  '${name}',`),
    '];',
    '',
    '/** The CLI’s flag names: every command’s flags, the notebook flags and the global flags. */',
    'export const CLI_FLAGS: readonly string[] = [',
    ...flags.map((flag) => `  '${flag}',`),
    '];',
    '',
  ].join('\n');
}

describe('the analytics catalogue’s CLI names and flags', () => {
  it('are generated from the CLI’s command definitions', () => {
    const want = generated();
    writeContract(GENERATED, want);
    expect(readFileSync(GENERATED, 'utf8')).toBe(want);
  });
});
