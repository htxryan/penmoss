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
  planKeyMigration,
  prefixedTitle,
} from '../src/keys';
import { extractKeyRefs } from '../src/links';
import { createFrontmatter, readNoteMeta, serializeFrontmatter } from '../src/frontmatter';
import { baseFilesOf, queryBase, queryJson } from '../src/bases';
import { KEY_MIGRATION_CASES } from './support/key-migration-cases';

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

describe('planKeyMigration (A1979)', () => {
  const folder = (
    id: string,
    parentId: string | null = null,
    keyPrefix?: string,
    keyFloor?: number,
    keyInherit?: boolean,
  ) =>
    [
      id,
      {
        id,
        parentId,
        ...(keyPrefix !== undefined ? { keyPrefix } : {}),
        ...(keyFloor !== undefined ? { keyFloor } : {}),
        ...(keyInherit !== undefined ? { keyInherit } : {}),
      },
    ] as const;

  it.each(KEY_MIGRATION_CASES)('$name', ({ folders, notes, migrate, expected }) => {
    const plan = planKeyMigration({
      folderId: migrate.folder,
      folders: new Map(
        folders.map((each) =>
          folder(
            each.name,
            each.parent ?? null,
            each.keys?.prefix,
            each.keys?.floor,
            each.keys?.inherit,
          ),
        ),
      ),
      notes: notes
        .filter((note) => note.folder === migrate.folder)
        .map((note) => ({
          id: note.title,
          title: note.title,
          key: note.key ?? null,
          kind: note.base ? 'base' : 'note',
          deleted: note.trashed === true,
        })),
      existingKeys: notes.map((note) => note.key),
      prefix: migrate.prefix ?? null,
    });
    expect({
      prefix: plan.prefix,
      floor: plan.floor,
      nextNumber: plan.nextNumber,
      items: plan.items.map((item) => [item.oldTitle, item.key, item.newTitle]),
    }).toEqual(expected);
  });

  it('prefers explicit normalised prefix over folder counter and inferred prefix', () => {
    const folders = new Map([folder('f1', null, 'PEN', 5, true)]);
    const plan = planKeyMigration({
      folderId: 'f1',
      folders,
      notes: [
        { id: 'n1', title: 'PEN-10: One' },
        { id: 'n2', title: 'BUG-3: Two' },
        { id: 'n3', title: 'BUG-1: Three' },
      ],
      existingKeys: [],
      prefix: ' bug ',
    });
    expect(plan.prefix).toBe('BUG');
    expect(plan.items.map((i) => [i.id, i.key, i.newTitle])).toEqual([
      ['n3', 'BUG-1', 'Three'],
      ['n2', 'BUG-3', 'Two'],
    ]);
    expect(plan.floor).toBe(3);
    expect(plan.nextNumber).toBe(4);
    expect(plan.counterAction).toEqual({
      kind: 'setFolderKeys',
      folderId: 'f1',
      config: { prefix: 'BUG', floor: 3, inherit: true },
    });
  });

  it('uses inherited ancestor folder prefix and raises ancestor floor instead of shadowing', () => {
    const folders = new Map([folder('parent', null, 'PEN', 20, true), folder('child', 'parent')]);
    const plan = planKeyMigration({
      folderId: 'child',
      folders,
      notes: [
        { id: 'n1', title: 'PEN-25: Newer' },
        { id: 'n2', title: 'BUG-1: Ignored' },
        { id: 'n3', title: 'BUG-2: Ignored' },
      ],
      existingKeys: [],
    });
    expect(plan.prefix).toBe('PEN');
    expect(plan.floor).toBe(25);
    expect(plan.nextNumber).toBe(26);
    expect(plan.items.map((i) => i.key)).toEqual(['PEN-25']);
    expect(plan.counterAction).toEqual({ kind: 'raiseFloor', folderId: 'parent', floor: 25 });
  });

  it('infers dominant prefix with ASCII tie-break and sorts duplicate numbers by note id', () => {
    const folders = new Map([folder('f1', null, undefined, undefined, false)]);
    const plan = planKeyMigration({
      folderId: 'f1',
      folders,
      notes: [
        { id: 'z-id', title: 'ALPHA-2: Second id' },
        { id: 'a-id', title: 'ALPHA-2: First id' },
        { id: 'b-id', title: 'BETA-1: Tied count 1' },
        { id: 'c-id', title: 'BETA-3: Tied count 2' },
      ],
      existingKeys: [],
    });
    expect(plan.prefix).toBe('ALPHA');
    expect(plan.items.map((i) => i.id)).toEqual(['a-id', 'z-id']);
    // Preserves target folder's keyInherit: false!
    expect(plan.counterAction).toEqual({
      kind: 'setFolderKeys',
      folderId: 'f1',
      config: { prefix: 'ALPHA', floor: 2, inherit: false },
    });
  });

  it('excludes bases, plugin items, deleted notes, and already-keyed notes', () => {
    const folders = new Map([folder('f1')]);
    const plan = planKeyMigration({
      folderId: 'f1',
      folders,
      notes: [
        { id: 'n1', title: 'PEN-1: Real note', kind: 'note' },
        { id: 'n2', title: 'PEN-2: Daily', kind: 'daily' },
        { id: 'b1', title: 'PEN-3: Board', kind: 'base' },
        { id: 'p1', title: 'PEN-4: Page', kind: 'app.penmoss.pages/page' },
        { id: 'd1', title: 'PEN-5: Deleted', deleted: true },
        { id: 'k1', title: 'PEN-6: Already keyed', key: 'PEN-99' },
      ],
      existingKeys: ['PEN-99'],
    });
    expect(plan.items.map((i) => i.id)).toEqual(['n1', 'n2']);
    expect(plan.floor).toBe(99);
    expect(plan.nextNumber).toBe(100);
  });

  it('includes trashed/existing notebook keys and ancestor floor when computing floor', () => {
    const folders = new Map([folder('f1', null, 'PEN', 50, true)]);
    const plan = planKeyMigration({
      folderId: 'f1',
      folders,
      notes: [{ id: 'n1', title: 'PEN-10: Legacy' }],
      existingKeys: ['PEN-72', 'OTHER-999'],
    });
    expect(plan.floor).toBe(72);
    expect(plan.nextNumber).toBe(73);
  });

  it('returns null counterAction on empty folder or invalid explicit prefix', () => {
    const folders = new Map([folder('f1', null, 'PEN', 10, true)]);
    const empty = planKeyMigration({
      folderId: 'f1',
      folders,
      notes: [],
      existingKeys: [],
    });
    expect(empty.prefix).toBe('PEN');
    expect(empty.floor).toBe(10);
    expect(empty.items).toEqual([]);
    expect(empty.counterAction).toBeNull();

    const invalid = planKeyMigration({
      folderId: 'f1',
      folders,
      notes: [{ id: 'n1', title: 'PEN-1: Note' }],
      existingKeys: [],
      prefix: '123-BAD',
    });
    expect(invalid).toEqual({
      prefix: null,
      floor: 0,
      nextNumber: 1,
      items: [],
      counterAction: null,
    });
  });
});
