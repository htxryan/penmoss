/**
 * The Obsidian vault converter (PEN-208 T4) on the fixture vault in `fixtures/obsidian-vault/`:
 * folders, notes, properties, tags, links, pictures and files, bases and property types (PEN-273),
 * what stays behind and why, and a second run that brings in only the new notes, linked to the
 * ones imported before.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  MAX_NOTE_MARKDOWN_BYTES,
  importedBefore,
  leftOutWhy,
  notebookPaths,
  planObsidianImport,
  type ObsidianPlan,
  type PlannedNote,
  type Vault,
  type VaultEntry,
} from '../src/import/obsidian';
import { MAX_ATTACHMENT_BYTES } from '../src/attachments';
import { serializeMarkdown } from '../src/markdown/serialize';

const ROOT = join(import.meta.dirname, 'fixtures/obsidian-vault');
const MADE = Date.UTC(2024, 0, 2);

function listed(dir: string): VaultEntry[] {
  return readdirSync(dir, { recursive: true, encoding: 'utf8' })
    .map((path) => join(dir, path))
    .filter((path) => statSync(path).isFile())
    .map((path) => ({
      path: relative(dir, path).split('\\').join('/'),
      size: statSync(path).size,
      created: MADE,
    }));
}

/** The fixture vault, with `more` files besides (synthetic: path to text, or a size alone). */
function vault(more: Record<string, string | number> = {}): Vault & { reads: string[] } {
  const reads: string[] = [];
  const extra = Object.entries(more).map(([path, value]) => ({
    path,
    size: typeof value === 'number' ? value : new TextEncoder().encode(value).length,
    created: MADE,
  }));
  return {
    name: 'Garden Vault',
    entries: [...listed(ROOT), ...extra],
    reads,
    read: (path) => {
      reads.push(path);
      const value = more[path];
      if (typeof value === 'number') {
        return Promise.reject(new Error(`read ${path}, a file too big to read`));
      }
      return Promise.resolve(
        typeof value === 'string'
          ? new TextEncoder().encode(value)
          : new Uint8Array(readFileSync(join(ROOT, path))),
      );
    },
  };
}

function counter() {
  let n = 0;
  return () => `NOTE${String(++n).padStart(2, '0')}`;
}

const note = (plan: ObsidianPlan, path: string): PlannedNote => {
  const found = plan.notes.find((each) => each.path === path);
  if (!found) throw new Error(`no ${path} in ${plan.notes.map((each) => each.path).join(', ')}`);
  return found;
};

/** A note's body as markdown, its links written with the linked notes' titles. */
function markdownOf(plan: ObsidianPlan, planned: PlannedNote): string {
  const titles = new Map(plan.notes.map((each) => [each.id, each.title]));
  return serializeMarkdown(
    { frontmatter: null, doc: planned.body },
    { links: { resolve: () => null, linkText: (id) => titles.get(id) ?? null } },
  );
}

describe('notebookPaths', () => {
  it('puts the paths a base names under the vault’s folder, and nothing else', () => {
    const at = (text: string) => notebookPaths(text, 'Vault');
    expect(at('file.inFolder("Books")')).toBe('file.inFolder("Vault/Books")');
    expect(at("file.inFolder('/Books/')")).toBe('file.inFolder("Vault/Books")');
    expect(at('file.inFolder("")')).toBe('file.inFolder("Vault")');
    expect(at('"Books" == file.folder && status == "Books"')).toBe(
      '"Vault/Books" == file.folder && status == "Books"',
    );
    expect(at('file.hasLink(file("Books/Dune.md"))')).toBe(
      'file.hasLink(file("Vault/Books/Dune.md"))',
    );
    expect(at('file.name.startsWith("Books")')).toBe('file.name.startsWith("Books")');
    expect(at('file.inFolder(')).toBe('file.inFolder(');
  });
});

describe('planObsidianImport', () => {
  it('makes a folder named after the vault, with a folder for each one holding notes', async () => {
    const plan = await planObsidianImport(vault(), { newId: counter() });
    expect(plan.vault).toBe('Garden Vault');
    expect(plan.folders).toEqual([
      { key: 'obsidian:', name: 'Garden Vault', parent: null },
      { key: 'obsidian:Books', name: 'Books', parent: 'obsidian:' },
      { key: 'obsidian:Projects', name: 'Projects', parent: 'obsidian:' },
    ]);
    expect(plan.notes.map((each) => [each.path, each.folder, each.title])).toEqual([
      ['Books/Overstory.md', 'obsidian:Books', 'The Overstory'],
      ['Broken.md', 'obsidian:', 'Broken'],
      ['Home.md', 'obsidian:', 'Home'],
      ['Ideas.md', 'obsidian:', 'Ideas'],
      ['Projects/Ideas.md', 'obsidian:Projects', 'Ideas'],
      ['Projects/Plan Two.md', 'obsidian:Projects', 'Plan Two'],
    ]);
    expect(plan.skipped).toBe(0);
  });

  it('keeps tags, created, the description and every property, in order and typed', async () => {
    const plan = await planObsidianImport(vault(), { newId: counter() });
    const home = note(plan, 'Home.md');
    expect(home.tags).toEqual(['books', 'reading']);
    // That day where this device is, not at Greenwich.
    expect(home.created).toBe(new Date(2025, 2, 14).getTime());
    expect(home.description).toBe('Where the reading starts.');
    expect(home.properties).toEqual([
      { name: 'aliases', value: ['Start'] },
      { name: 'status', value: 'reading' },
      { name: 'rating', value: 4.5 },
      { name: 'lent', value: false },
      { name: 'started', value: '2026-11-30' },
      { name: 'finished', value: '2026-12-01T09:30' },
      { name: 'shelves', value: ['fiction', 'trees'] },
      { name: 'source', value: { shop: 'Daunt', price: 10.99 } },
      // Text in the file, a Number to Obsidian (`.obsidian/types.json`).
      { name: 'pages', value: 320 },
      // Empty, a Checkbox to Obsidian: it stays one.
      { name: 'reviewed', value: null, type: 'checkbox' },
    ]);
    expect(note(plan, 'Ideas.md').tags).toEqual(['idea', 'later']);
    expect(note(plan, 'Books/Overstory.md').tags).toEqual(['book']);
    // No `created`: the file's.
    expect(note(plan, 'Ideas.md').created).toBe(MADE);
  });

  it('points links at the notes they name, as Obsidian finds them', async () => {
    const plan = await planObsidianImport(vault(), { newId: counter() });
    const id = (path: string) => note(plan, path).id;
    const markdown = markdownOf(plan, note(plan, 'Home.md'));
    // By name; by path with a heading and alias; a clash goes to the shortest path; unknown.
    expect(markdown).toContain(
      'See [[The Overstory]], [[The Overstory#Chestnut|the chestnut chapter]], [[Ideas]], ' +
        '[[Ideas]] and [[Nowhere]].',
    );
    const links = JSON.stringify(note(plan, 'Home.md').body.toJSON());
    expect(links).toContain(`"noteId":"${id('Ideas.md')}","target":"Ideas"`);
    expect(links).toContain(`"noteId":"${id('Projects/Ideas.md')}","target":"Projects/Ideas"`);
    // A markdown link to a note becomes a link to it.
    expect(links).toContain(`"noteId":"${id('Projects/Plan Two.md')}"`);
    expect(markdown).toContain('[[Plan Two|the plan]]');
    // An embed of a note's section.
    expect(markdown).toContain('![[The Overstory#Chestnut]]');
    // Relative to the note's folder, and back to Home.
    expect(markdownOf(plan, note(plan, 'Projects/Plan Two.md'))).toContain('See [[Ideas]]');
    expect(JSON.stringify(note(plan, 'Projects/Plan Two.md').body.toJSON())).toContain(
      `"noteId":"${id('Ideas.md')}"`,
    );
    expect(JSON.stringify(note(plan, 'Books/Overstory.md').body.toJSON())).toContain(
      `"noteId":"${id('Home.md')}"`,
    );
    expect(plan.unresolved).toBe(1);
  });

  it('stores each picture and file once, shown by every syntax', async () => {
    const plan = await planObsidianImport(vault(), { newId: counter() });
    const paths = [...plan.files.keys()];
    expect(paths).toHaveLength(2);
    const png = paths.find((path) => path.endsWith('.png'))!;
    const pdf = paths.find((path) => path.endsWith('.pdf'))!;
    expect(png).toMatch(/^attachments\/[0-9a-f]{64}\.png$/);
    expect(pdf).toMatch(/^attachments\/[0-9a-f]{64}\.pdf$/);
    expect(plan.files.get(png)).toEqual(
      new Uint8Array(readFileSync(join(ROOT, 'Attachments/photo.png'))),
    );
    const markdown = markdownOf(plan, note(plan, 'Home.md'));
    expect(markdown).toContain('[the paper](' + pdf + ')');
    expect(markdown).toContain(`![|300](${png})`);
    expect(markdown).toContain(
      `Inline ![](${png}) in text, ![a tree](${png}), and [paper.pdf](${pdf}) too.`,
    );
    expect(markdown).toContain(`[paper.pdf](${pdf})`);
    // Obsidian's own syntax stays as written.
    expect(markdown).toContain('> [!note] A callout');
    expect(markdown).toContain('==Highlighted== and %%a comment%% stay. ^block-id');
  });

  it('lists what it leaves out and why', async () => {
    const plan = await planObsidianImport(
      vault({ 'Huge.md': MAX_NOTE_MARKDOWN_BYTES + 1, 'Survey.mov': MAX_ATTACHMENT_BYTES + 1 }),
      { newId: counter() },
    );
    expect(plan.leftOut).toEqual(
      expect.arrayContaining([
        { path: '.trash/', reason: 'trash' },
        { path: '.obsidian/', reason: 'settings' },
        { path: 'Beds.canvas', reason: 'canvas' },
        { path: 'Unused.png', reason: 'unused' },
        { path: 'Broken.md', reason: 'frontmatter' },
        { path: 'Home.md', reason: 'field', detail: 'id' },
        { path: 'Huge.md', reason: 'long' },
        { path: 'Survey.mov', reason: 'large' },
      ]),
    );
    expect(plan.leftOut).toHaveLength(8);
    expect(plan.leftOut.map((item) => `${item.path}: ${leftOutWhy(item)}`)).toEqual(
      expect.arrayContaining([
        '.obsidian/: Obsidian’s settings and plugins',
        'Home.md: “id” is one of Penmoss’s own fields',
        'Huge.md: a note over 256 KB',
        'Survey.mov: over 50 MB',
        'Unused.png: no note shows or links it',
      ]),
    );
    // Frontmatter that isn't YAML is kept, at the top of the note.
    expect(markdownOf(plan, note(plan, 'Broken.md'))).toBe(
      "```yaml\ntitle: [unclosed\n```\n\nIts frontmatter isn't YAML.\n",
    );
  });

  it('makes each .base file a base, its paths the notebook’s, its other views kept', async () => {
    const plan = await planObsidianImport(vault(), { newId: counter() });
    expect(plan.bases).toHaveLength(1);
    const [seeds] = plan.bases;
    expect(seeds).toMatchObject({
      path: 'Seeds.base',
      folder: 'obsidian:',
      title: 'Seeds',
      created: MADE,
      notShown: [],
    });
    const base = seeds!.definition;
    expect(base.filters).toEqual({
      and: ['file.inFolder("Garden Vault/Books")', 'file.folder != "Garden Vault/Projects"'],
    });
    expect(base.formulas).toEqual({
      shelf: 'if(file.path.startsWith("Garden Vault/Books/"), "Shelf", "Elsewhere")',
      rated: 'rating > 3',
    });
    expect(base.properties).toEqual({ rating: { displayName: 'Stars' } });
    // Two views of one name: the second is renamed, as Penmoss's names are each a view's own.
    expect(base.views.map((view) => [view.type, view.name])).toEqual([
      ['table', 'Seeds'],
      ['table', 'Seeds 2'],
      ['map', 'Plot'],
    ]);
    expect(base.views[1]!.filters).toEqual({
      or: ['file.path == "Garden Vault/Books/Overstory.md"', 'file.hasTag("idea")'],
    });
    // A view Penmoss doesn't show keeps every key, so the file writes it back.
    expect(base.views[2]!.settings).toEqual({ zoom: 4 });
    expect(new Set(base.views.map((view) => view.id)).size).toBe(3);
  });

  it('gives a base with no view a Table, and leaves out one it can’t read', async () => {
    const plan = await planObsidianImport(
      vault({ 'Empty.base': '', 'Bad.base': 'views: [unclosed\n' }),
      { newId: counter() },
    );
    const empty = plan.bases.find((each) => each.path === 'Empty.base');
    expect(empty?.definition.views.map((view) => [view.type, view.name])).toEqual([
      ['table', 'Table'],
    ]);
    const bad = plan.leftOut.find((item) => item.path === 'Bad.base');
    expect(bad).toMatchObject({ reason: 'base' });
    expect(leftOutWhy(bad!)).toMatch(/^a base Penmoss can’t read: /);
    expect(plan.bases.some((each) => each.path === 'Bad.base')).toBe(false);
  });

  it('puts a base’s paths under the folder an earlier run made, wherever it is now', async () => {
    const plan = await planObsidianImport(vault(), {
      newId: counter(),
      rootPath: 'Archive/Garden',
    });
    expect(plan.bases[0]!.definition.filters).toEqual({
      and: ['file.inFolder("Archive/Garden/Books")', 'file.folder != "Archive/Garden/Projects"'],
    });
  });

  it('reads .obsidian/types.json as the notebook’s property types', async () => {
    const plan = await planObsidianImport(vault(), { newId: counter() });
    expect(plan.schema).toEqual({
      rating: 'number',
      pages: 'number',
      reviewed: 'checkbox',
      started: 'date',
    });
  });

  it('never reads a file it leaves out for its size', async () => {
    const source = vault({ 'Huge.md': MAX_NOTE_MARKDOWN_BYTES + 1, 'Survey.mov': 60_000_000 });
    const plan = await planObsidianImport(source, { newId: counter() });
    expect(plan.notes.some((each) => each.path === 'Huge.md')).toBe(false);
    expect(source.reads).not.toContain('Huge.md');
    expect(source.reads).not.toContain('Survey.mov');
  });

  it('a second run brings in only the new notes, in the folders made before, linked to the old', async () => {
    const first = await planObsidianImport(vault(), { newId: counter() });
    const before = {
      notes: new Map([...first.notes, ...first.bases].map((each) => [each.path, each.id] as const)),
      folders: new Map([
        ['', 'FOLDER-TOP'],
        ['Projects', 'FOLDER-PROJECTS'],
      ]),
    };
    const progress: number[][] = [];
    const second = await planObsidianImport(
      vault({
        'Projects/Next.md': 'Follows [[Home]] and [[The Overstory]] by its file: [[Overstory]].\n',
        'Reading/Queue.md': 'Next: [[Next]].\n',
      }),
      {
        newId: counter(),
        before,
        progress: (done, total) => progress.push([done, total]),
      },
    );
    expect(second.skipped).toBe(6);
    // A base brought in before isn't brought in again.
    expect(second.bases).toEqual([]);
    expect(second.notes.map((each) => [each.path, each.folder])).toEqual([
      ['Projects/Next.md', 'FOLDER-PROJECTS'],
      ['Reading/Queue.md', 'obsidian:Reading'],
    ]);
    // Only the folder an earlier run didn't make, inside the one it did.
    expect(second.folders).toEqual([
      { key: 'obsidian:Reading', name: 'Reading', parent: 'FOLDER-TOP' },
    ]);
    const next = JSON.stringify(note(second, 'Projects/Next.md').body.toJSON());
    expect(next).toContain(`"noteId":"${before.notes.get('Home.md')}"`);
    expect(next).toContain(`"noteId":"${before.notes.get('Books/Overstory.md')}"`);
    // A title isn't a file name: Obsidian wouldn't find it either.
    expect(second.unresolved).toBe(1);
    expect(progress).toEqual([
      [1, 2],
      [2, 2],
    ]);
  });

  it('finds what an earlier run made from the notes that came from the vault', () => {
    const parents: Record<string, string | null> = { F1: null, F2: 'F1', F3: 'F2', F9: null };
    const found = importedBefore(
      [
        { id: 'N1', path: 'Home.md', folder: 'F1' },
        { id: 'N2', path: 'Books/Old/Overstory.md', folder: 'F3' },
        // Moved to the top since: still skipped, but no folder stands for its path.
        { id: 'N3', path: 'Projects/Ideas.md', folder: null },
      ],
      (id) => parents[id] ?? null,
    );
    expect(found.notes).toEqual(
      new Map([
        ['Home.md', 'N1'],
        ['Books/Old/Overstory.md', 'N2'],
        ['Projects/Ideas.md', 'N3'],
      ]),
    );
    expect(found.folders).toEqual(
      new Map([
        ['', 'F1'],
        ['Books/Old', 'F3'],
        ['Books', 'F2'],
      ]),
    );
  });
});

describe('what a vault may hold', () => {
  const plan = (files: Record<string, string>) =>
    planObsidianImport(
      { ...vault(files), entries: vault(files).entries.slice(-Object.keys(files).length) },
      {
        newId: counter(),
      },
    );

  it('takes a note whose link has a % that encodes nothing', async () => {
    const { notes } = await plan({
      'a.md': '[Growth](b.md#100%)\n',
      'b.md': '# 100%\n',
    });
    expect(notes).toHaveLength(2);
    expect(JSON.stringify(notes[0]!.body.toJSON())).toContain('"heading":"100%"');
  });

  it('finds a note and a picture whose names are spelled with combining accents', async () => {
    const cafe = 'Cafe\u0301';
    const made = await plan({
      'a.md': 'See [[Caf\u00e9]] and ![[r\u00e9sum\u00e9.pdf]].\n',
      [`${cafe}.md`]: 'x\n',
      ['re\u0301sume\u0301.pdf']: '%PDF-1.7',
    });
    expect(made.unresolved).toBe(0);
    expect(made.leftOut).toEqual([]);
    expect(made.notes.map((each) => each.title)).toContain('Caf\u00e9');
  });

  it("keeps a date's day, wherever this device is", async () => {
    const { notes } = await plan({ 'a.md': '---\ncreated: 2026-01-02\n---\nx\n' });
    expect(new Date(notes[0]!.created!).getDate()).toBe(2);
  });

  it('says a created that is no date stayed behind', async () => {
    const { leftOut } = await plan({ 'a.md': '---\ncreated: last spring\n---\nx\n' });
    expect(leftOut).toEqual([{ path: 'a.md', reason: 'field', detail: 'created' }]);
  });

  it('brings the file a picture links to', async () => {
    const { files, notes, leftOut } = await plan({
      'a.md': '[![Plan](plan.png)](plan.pdf)\n',
      'plan.pdf': '%PDF-1.7',
      'plan.png': '\u0089PNG',
    });
    expect(leftOut).toEqual([]);
    const href = [...files.keys()].find((path) => path.endsWith('.pdf'))!;
    expect(serializeMarkdown({ frontmatter: null, doc: notes[0]!.body })).toContain(`(${href})`);
  });

  it('a second run does not say the files of the notes already here were left out', async () => {
    const files = {
      'a.md': '![](<my plan.png>) and [b](the%20list.pdf)\n',
      'my plan.png': '\u0089PNG',
      'the list.pdf': '%PDF-1.7',
      'spare.png': '\u0089PNG',
    };
    const { leftOut } = await planObsidianImport(
      { ...vault(files), entries: vault(files).entries.slice(-Object.keys(files).length) },
      { newId: counter(), before: { notes: new Map([['a.md', 'N1']]), folders: new Map() } },
    );
    expect(leftOut).toEqual([{ path: 'spare.png', reason: 'unused' }]);
  });
});
