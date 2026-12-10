/**
 * Core's analytics catalogue lists the local MCP server's tools from a generated file (T19 of
 * PEN-219), so a new tool is catalogued by running this with PENMOSS_WRITE_CONTRACTS=1, never by
 * typing its name twice.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { agentBlocks, agentKinds, SHIPPED_AGENT_FILES } from '@penmoss/plugins/agent';
import { SHIPPED } from '@penmoss/plugins/shipped';
import { localTools } from '../src/local/mcp';
import { LIST_PLUGINS, pluginTools } from '../src/local/tools';

const GENERATED = fileURLToPath(
  new URL('../../core/src/analytics/tool-names.gen.ts', import.meta.url),
);

function generated(): string {
  const own = localTools(true);
  // Penmoss's own plugins' tools by name (PEN-296 T5); any other plugin's as plugin.tool.
  const plugins = SHIPPED.map((manifest) => ({
    manifest,
    shipped: true,
    files: SHIPPED_AGENT_FILES[manifest.id] ?? new Map<string, string>(),
  }));
  const kinds = pluginTools(
    {
      // The Mac app previews pages (PEN-335): preview_page is one of the tools.
      kinds: agentKinds(plugins).map((kind) =>
        kind.kind === 'app.penmoss.pages/page'
          ? { ...kind, preview: () => Promise.resolve({ error: 'not here' }) }
          : kind,
      ),
      blocks: agentBlocks(plugins),
    },
    new Set(own.map((tool) => tool.name)),
  );
  const names = new Set([...own, LIST_PLUGINS, ...kinds].map((tool) => tool.name));
  names.add('plugin.tool');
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
