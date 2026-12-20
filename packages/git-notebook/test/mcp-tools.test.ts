/**
 * The MCP tool definitions (T50, A830): what `tools/list` advertises changes only on purpose. The
 * fixture is what `penmoss mcp` serves without meaning (comment tools aside): the deleted remote
 * server's names and schemas, so agents' calls mean what they meant there, in a git notebook's
 * words.
 */
import { describe, expect, it } from 'vitest';
import { writeContract } from '@penmoss/test-kit/contracts';
import {
  adviceFor,
  checkArguments,
  COMMENT_TOOL_NAMES,
  commentToolDefinitions,
  describeRefusal,
  toolDefinitions,
} from '../src/local/tools';
import { localTools } from '../src/local/mcp';
import fixture from './fixtures/mcp-tool-list.json';

describe('shared MCP tool definitions', () => {
  it('list exactly what the fixture holds', () => {
    const listed = toolDefinitions().map((tool) => ({
      name: tool.name,
      title: tool.title,
      description: tool.description,
      inputSchema: tool.inputSchema,
      annotations: tool.annotations,
    }));
    // After changing a tool: PENMOSS_WRITE_CONTRACTS=1 … vitest run mcp-tools router, then Prettier.
    writeContract(new URL('./fixtures/mcp-tool-list.json', import.meta.url), listed);
    expect(JSON.stringify(listed)).toBe(JSON.stringify(fixture));
  });

  it('say what a git notebook takes, and give its advice', () => {
    const local = toolDefinitions();
    expect(local.find((tool) => tool.name === 'attach_file')!.description).toContain(
      'at most 50 MB (file_too_large)',
    );
    expect(adviceFor('file_too_large')).toContain('at most 50 MB');
    expect(describeRefusal({ code: 'text_ambiguous', message: 'More than one match' })).toBe(
      'More than one match (text_ambiguous).\nMake find longer so it occurs once, or set all: true to replace every occurrence.',
    );
    const create = local.find((tool) => tool.name === 'create_note')!;
    expect(checkArguments(create.inputSchema, { title: 'x', nope: 1 })).toEqual({
      problem: expect.stringContaining('unknown argument nope') as string,
    });
  });

  it("keep the remote server's comment tools apart, with its names and arguments (A1064)", () => {
    const comments = commentToolDefinitions();
    expect(comments.map((tool) => tool.name)).toEqual([...COMMENT_TOOL_NAMES]);
    expect(toolDefinitions().some((tool) => tool.name.includes('comment'))).toBe(false);
    const args = Object.fromEntries(
      comments.map((tool) => [
        tool.name,
        [Object.keys(tool.inputSchema.properties), tool.inputSchema.required ?? []],
      ]),
    );
    expect(args).toEqual({
      list_comment_threads: [['id', 'status', 'sentToMe', 'pull'], []],
      read_comment_thread: [
        ['id', 'threadId', 'pull'],
        ['id', 'threadId'],
      ],
      create_comment_thread: [
        ['id', 'body', 'quote', 'occurrence'],
        ['id', 'body'],
      ],
      reply_to_comment_thread: [
        ['id', 'threadId', 'body'],
        ['id', 'threadId', 'body'],
      ],
      resolve_comment_thread: [
        ['id', 'threadId'],
        ['id', 'threadId'],
      ],
    });
    expect(comments.filter((tool) => tool.write).map((tool) => tool.name)).toEqual([
      'create_comment_thread',
      'reply_to_comment_thread',
      'resolve_comment_thread',
    ]);
    expect(adviceFor('quote_not_found')).toContain('read_note');
  });

  it('derives handlers, routing, spanning and freshness metadata from each ToolSpec (PEN-405)', () => {
    const tools = localTools();
    expect(tools.length).toBe(59);
    for (const tool of tools) {
      expect(typeof tool.handler, tool.name).toBe('function');
      if (tool.transfer) expect(tool.route, tool.name).toBeDefined();
      if (tool.merge) expect(tool.spans, tool.name).toBe(true);
    }
    expect(tools.filter((tool) => tool.writesLock).map((tool) => tool.name)).toEqual([
      'get_daily_note',
      'read_comment_thread',
    ]);
    expect(tools.filter((tool) => tool.saysPulled).map((tool) => tool.name)).toEqual([
      'search_notes',
      'list_recent',
    ]);
    expect(tools.filter((tool) => tool.transfer).map((tool) => tool.name)).toEqual([
      'move_note',
      'copy_note',
      'move_folder',
      'copy_folder',
    ]);
  });
});
