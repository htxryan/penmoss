/**
 * Core's analytics catalogue lists the local MCP server's tools from a generated file (T19 of
 * PEN-219), so a new tool is catalogued by running this with PENMOSS_WRITE_CONTRACTS=1, never by
 * typing its name twice.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { localTools } from '../src/local/mcp';

const GENERATED = fileURLToPath(
  new URL('../../core/src/analytics/tool-names.gen.ts', import.meta.url),
);

function generated(): string {
  const names = new Set(localTools(true).map((tool) => tool.name));
  return [
    '// Written by packages/git-notebook/test/tool-names.test.ts from the tools’ definitions. After',
    '// adding a tool: PENMOSS_WRITE_CONTRACTS=1 pnpm --filter @penmoss/git-notebook exec vitest run tool-names',
    '',
    '/** The local MCP server’s tools, in list order. */',
    'export const TOOL_NAMES: readonly string[] = [',
    ...[...names].map((name) => `  '${name}',`),
    '];',
    '',
  ].join('\n');
}

describe('the analytics catalogue’s tool names', () => {
  it('are generated from the tools’ definitions', () => {
    const want = generated();
    if (process.env['PENMOSS_WRITE_CONTRACTS'] === '1') writeFileSync(GENERATED, want);
    expect(readFileSync(GENERATED, 'utf8')).toBe(want);
  });
});
