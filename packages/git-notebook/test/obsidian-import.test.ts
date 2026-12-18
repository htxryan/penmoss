/**
 * An Obsidian vault into a notebook (PEN-208 T4), as the CLI does it: core's fixture vault in,
 * the files the notebook renders out, with folders, properties, tags, links, pictures, bases and
 * property types (PEN-273); then a second run that brings in only a new note, in the folder made before, linked to the old ones.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import type { Vault } from '@penmoss/core/obsidian';
import { describe, expect, it } from 'vitest';
import { LocalNotebook } from '../src/local';
import { testNotebook } from './support/notebooks';

const ROOT = join(import.meta.dirname, '../../core/test/fixtures/obsidian-vault');

function vault(more: Record<string, string> = {}): Vault {
  const entries = readdirSync(ROOT, { recursive: true, encoding: 'utf8' })
    .filter((path) => statSync(join(ROOT, path)).isFile())
    .map((path) => ({
      path: path.split('\\').join('/'),
      size: statSync(join(ROOT, path)).size,
      created: Date.UTC(2024, 0, 2),
    }));
  for (const [path, text] of Object.entries(more))
    entries.push({ path, size: text.length, created: 0 });
  return {
    name: 'Garden Vault',
    entries,
    read: (path) =>
      Promise.resolve(
        more[path] !== undefined
          ? new TextEncoder().encode(more[path])
          : new Uint8Array(readFileSync(join(ROOT, path))),
      ),
  };
}

describe('importing an Obsidian vault', () => {
  it('renders the vault as a folder of notes, and a second run adds only what is new', async () => {
    const nb = testNotebook();
    const clone = await nb.open('Agent', { create: true, kind: 'agent' });
    const notebook = new LocalNotebook(clone.ops, nb.clock);

    const { plan, taken } = await notebook.importObsidian(vault());
    // Six notes and a base.
    expect(Object.keys(taken.notes)).toHaveLength(7);
    expect(Object.keys(taken.folders)).toHaveLength(3);
    expect(taken.missingFiles).toBe(0);
    await clone.engine.sync();
    const files = nb.rendered();
    const home = files.get('Garden Vault/Home.md')!;
    expect(home).toBeDefined();
    // Penmoss's keys, then the properties in the vault's order, each of its type.
    expect(home).toMatch(
      /^---\nid: \S+\ntitle: Home\ndescription: Where the reading starts\.\ncreated: 2025-03-1[34]T[^\n]+\nupdated: [^\n]+\ntags: \[books, reading\]\naliases: \[Start\]\nstatus: reading\nrating: 4\.5\nlent: false\nstarted: 2026-11-30\nfinished: 2026-12-01T09:30\nshelves: \[fiction, trees\]\nsource:\n {2}shop: Daunt\n {2}price: 10\.99\npages: 320\nreviewed:\n---\n/,
    );
    expect(home).toContain('[[The Overstory#Chestnut|the chestnut chapter]]');
    expect(home).toMatch(/!\[\|300\]\(\.\.\/attachments\/[0-9a-f]{64}\.png\)/);
    expect(files.has('Garden Vault/Books/The Overstory.md')).toBe(true);
    expect(files.has('Garden Vault/Projects/Plan Two.md')).toBe(true);
    for (const path of plan.files.keys()) expect(nb.files()).toContain(path);
    // Where it came from is kept in the note, not written to its file.
    expect(home).not.toContain('obsidian');
    // The base, its folder the notebook's, its Map view kept for Obsidian.
    const seeds = files.get('Garden Vault/Seeds.base')!;
    expect(seeds).toContain('file.inFolder("Garden Vault/Books")');
    expect(seeds).toContain('name: Seeds 2');
    expect(seeds).toMatch(/- type: map\n\s+name: Plot\n\s+zoom: 4/);
    expect(notebook.listBases().map((base) => [base.title, base.folder])).toEqual([
      ['Seeds', 'Garden Vault'],
    ]);
    // `.obsidian/types.json` types the properties the notebook didn't type yet.
    expect(notebook.propertySchema().properties).toEqual([
      { name: 'pages', type: 'number' },
      { name: 'rating', type: 'number' },
      { name: 'reviewed', type: 'checkbox' },
      { name: 'started', type: 'date' },
    ]);

    const again = await notebook.importObsidian(vault({ 'Projects/Next.md': 'After [[Home]].\n' }));
    expect(again.plan.skipped).toBe(6);
    expect(again.plan.folders).toEqual([]);
    expect(Object.keys(again.taken.notes)).toHaveLength(1);
    await clone.engine.sync();
    const next = nb.rendered().get('Garden Vault/Projects/Next.md');
    expect(next).toContain('After [[Home]].');
    expect(
      [...nb.rendered().keys()].filter((path) => path.startsWith('Garden Vault')),
    ).toHaveLength(8);
  });

  it('brings in List views as Obsidian 1.15 writes them, with their markers, indent and separator (B8)', async () => {
    const nb = testNotebook();
    const clone = await nb.open('Agent', { create: true, kind: 'agent' });
    const notebook = new LocalNotebook(clone.ops, nb.clock);
    // The file Obsidian 1.15.1 wrote in a vault made in the test VM.
    const written = readFileSync(join(ROOT, '..', 'bases', 'list.base'), 'utf8');
    await notebook.importObsidian(vault({ 'Reading.base': written }));
    await clone.engine.sync();
    const reading = nb.rendered().get('Garden Vault/Reading.base')!;
    expect(reading).toContain(
      '  - type: list\n    name: Reading List\n    markers: number\n    indentProperties: false\n    separator: " · "\n',
    );
    expect(reading).toContain(
      '  - type: list\n    name: Plain\n    markers: none\n    indentProperties: true\n',
    );
    const base = notebook.listBases().find((each) => each.title === 'Reading')!;
    const views = notebook.readBaseFile(base.id).definition.views;
    expect(views.map((view) => [view.type, view.name])).toEqual([
      ['table', 'View'],
      ['list', 'Reading List'],
      ['kanban', 'View 2'],
      ['list', 'Plain'],
    ]);
    expect(views[1]!.settings).toEqual({
      markers: 'number',
      indentProperties: false,
      separator: ' · ',
    });
  });
});
