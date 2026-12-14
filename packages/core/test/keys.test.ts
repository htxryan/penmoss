import { describe, expect, it } from 'vitest';
import {
  compareNoteKeys,
  conflictsForNote,
  effectiveFolderKeyConfig,
  findKeyConflicts,
  formatNoteKey,
  keyMentionRanges,
  keyPrefixProblem,
  nextKeyForPrefix,
  normaliseKeyPrefix,
  noteKeyProblem,
  parseNoteKey,
  parseTitleKeyPrefix,
  prefixedTitle,
} from '../src/keys';
import { extractKeyRefs } from '../src/links';
import { createFrontmatter, readNoteMeta, serializeFrontmatter } from '../src/frontmatter';
import { baseFilesOf, queryBase, queryJson } from '../src/bases';

describe('note keys', () => {
  it('validates and normalises prefixes and keys', () => {
    expect(normaliseKeyPrefix(' pen ')).toBe('PEN');
    expect(normaliseKeyPrefix('q1')).toBe('Q1');
    expect(normaliseKeyPrefix('1ABC')).toBeNull();
    expect(normaliseKeyPrefix('TOO-LONG-PREFIX')).toBeNull();
    expect(keyPrefixProblem('')).not.toBeNull();
    expect(keyPrefixProblem('PEN')).toBeNull();

    expect(parseNoteKey('pen-342')).toEqual({ prefix: 'PEN', number: 342, key: 'PEN-342' });
    expect(parseNoteKey('PEN-0')).toBeNull();
    expect(parseNoteKey('PEN-01')).toBeNull();
    expect(noteKeyProblem('PEN-42')).toBeNull();
    expect(noteKeyProblem('bad')).not.toBeNull();
    expect(formatNoteKey('pen', 7)).toBe('PEN-7');
  });

  it('sorts keys naturally by prefix then numeric sequence', () => {
    const sorted = [null, 'PEN-10', 'OPS-2', 'PEN-2', 'PEN-1', undefined].sort(compareNoteKeys);
    expect(sorted).toEqual(['OPS-2', 'PEN-1', 'PEN-2', 'PEN-10', null, undefined]);
  });

  it('formats prefixed titles for rendered git filenames', () => {
    expect(prefixedTitle('PEN-342', 'Fix sync')).toBe('PEN-342 Fix sync');
    expect(prefixedTitle('PEN-342', '')).toBe('PEN-342');
    expect(prefixedTitle(null, 'Plain note')).toBe('Plain note');
  });

  it('scans bare key mentions while skipping URLs, paths, and compound tokens', () => {
    const text =
      'See PEN-12 and (PEN-34), not foo-PEN-56, not PEN-78-bar, not https://example.com/issues/PEN-99, not path/PEN-100.';
    const all = keyMentionRanges(text);
    expect(all.map((m) => m.key)).toEqual(['PEN-12', 'PEN-34']);
    const known = new Set(['PEN-34']);
    expect(keyMentionRanges(text, { knownKeys: known }).map((m) => m.key)).toEqual(['PEN-34']);
  });

  it('extracts prose key refs while skipping code blocks, inline code, and links', () => {
    const refs = extractKeyRefs({
      type: 'doc',
      content: [
        {
          type: 'paragraph',
          content: [
            { type: 'text', text: 'Follows ' },
            { type: 'text', text: 'PEN-10', marks: [{ type: 'code' }] },
            { type: 'text', text: ' and ' },
            {
              type: 'text',
              text: 'PEN-11',
              marks: [{ type: 'link', attrs: { href: 'https://x.test' } }],
            },
            { type: 'text', text: ' plus PEN-12 in prose.' },
          ],
        },
        {
          type: 'codeBlock',
          content: [{ type: 'text', text: 'PEN-13 in code block' }],
        },
      ],
    });
    expect(refs.map((r) => r.key)).toEqual(['PEN-12']);
  });

  it('resolves inherited folder key config and allocates monotonic next keys', () => {
    const folders = new Map([
      ['plan', { id: 'plan', parentId: null, keyPrefix: 'PEN', keyFloor: 340, keyInherit: true }],
      ['issues', { id: 'issues', parentId: 'plan' }],
      [
        'private',
        { id: 'private', parentId: null, keyPrefix: 'PRV', keyFloor: 5, keyInherit: false },
      ],
      ['private-child', { id: 'private-child', parentId: 'private' }],
    ]);
    expect(effectiveFolderKeyConfig('issues', folders)).toEqual({
      folderId: 'plan',
      config: { prefix: 'PEN', floor: 340, inherit: true },
    });
    expect(effectiveFolderKeyConfig('private', folders)?.config.prefix).toBe('PRV');
    expect(effectiveFolderKeyConfig('private-child', folders)).toBeNull();

    expect(nextKeyForPrefix('PEN', ['PEN-12', 'PEN-341', 'OPS-999'], 340)).toEqual({
      prefix: 'PEN',
      number: 342,
      key: 'PEN-342',
    });
    expect(nextKeyForPrefix('PEN', ['PEN-10'], 350)).toEqual({
      prefix: 'PEN',
      number: 351,
      key: 'PEN-351',
    });
  });

  it('detects duplicate keys on live notes and ignores trashed notes', () => {
    const conflicts = findKeyConflicts([
      { id: 'n2', key: 'PEN-5' },
      { id: 'n1', key: 'PEN-5' },
      { id: 'n3', key: 'PEN-5', deleted: true },
      { id: 'n4', key: 'PEN-6' },
    ]);
    expect([...conflicts.entries()]).toEqual([['PEN-5', ['n1', 'n2']]]);
    expect(conflictsForNote('n1', 'PEN-5', conflicts)).toEqual(['n2']);
    expect(conflictsForNote('n4', 'PEN-6', conflicts)).toEqual([]);
  });

  it('parses legacy title prefixes for migration', () => {
    expect(parseTitleKeyPrefix('PEN-342: Auto keys')).toEqual({
      prefix: 'PEN',
      number: 342,
      key: 'PEN-342',
      trimmedTitle: 'Auto keys',
    });
    expect(parseTitleKeyPrefix('PEN-7 Fix sync', 'PEN')).toEqual({
      prefix: 'PEN',
      number: 7,
      key: 'PEN-7',
      trimmedTitle: 'Fix sync',
    });
    expect(parseTitleKeyPrefix('OPS-7 Fix sync', 'PEN')).toBeNull();
  });

  it('keeps id on line 1 of frontmatter followed by key', () => {
    const fm = createFrontmatter({
      id: '01M9R161CP2ZMBVHZ9J10J21CJ',
      key: 'PEN-342',
      title: 'Test',
    });
    const text = serializeFrontmatter(fm);
    const lines = text.trim().split('\n');
    expect(lines[0]).toBe('id: 01M9R161CP2ZMBVHZ9J10J21CJ');
    expect(lines[1]).toBe('key: PEN-342');
    expect(readNoteMeta(fm).key).toBe('PEN-342');
  });

  it('exposes file.key in Bases with natural numeric sorting', () => {
    const files = baseFilesOf([
      {
        id: 'a',
        title: 'Ten',
        key: 'PEN-10',
        folderPath: '',
        createdAt: 1,
        updatedAt: 1,
        size: 1,
        tags: [],
      },
      {
        id: 'b',
        title: 'Two',
        key: 'PEN-2',
        folderPath: '',
        createdAt: 1,
        updatedAt: 1,
        size: 1,
        tags: [],
      },
    ]);
    const res = queryBase({
      base: {
        properties: {},
        formulas: {},
        summaries: {},
        views: [
          {
            id: 'v1',
            type: 'table',
            name: 'Table',
            order: ['file.key', 'file.name'],
            sort: [{ property: 'file.key', direction: 'ASC' }],
            summaries: {},
          },
        ],
      },
      files,
    });
    expect(res?.rows.map((r) => r.values['file.key'])).toEqual(['PEN-2', 'PEN-10']);

    // Board/cards views that omit file.key from `order` still emit `key` on QueryJson rows so
    // Android, CLI and MCP render inline key chips identically to the web client.
    const board = queryBase({
      base: {
        properties: {},
        formulas: {},
        summaries: {},
        views: [
          {
            id: 'v2',
            type: 'kanban',
            name: 'Board',
            order: ['file.name'],
            sort: [{ property: 'file.key', direction: 'ASC' }],
            summaries: {},
          },
        ],
      },
      files,
    });
    expect(queryJson(board!).rows.map((r) => r.key)).toEqual(['PEN-2', 'PEN-10']);
  });
});
