/**
 * An Obsidian import plan as a bundle (PEN-208 T4): each note built as its document, with its
 * title, created time, tags, properties, description and source, and its body's links as planned.
 */
import { parseMarkdown } from '@penmoss/core';
import type { ObsidianPlan } from '@penmoss/core/obsidian';
import * as Y from '@y/y';
import { describe, expect, it } from 'vitest';
import { readDescription, readTitle } from '../src/note';
import { obsidianBundle, readObsidianSource } from '../src/obsidian';
import { readProperties } from '../src/properties';
import { frontmatterTags } from '../src/tags';
import { bodyMarkdown } from '../src/markdown';

const plan = (): ObsidianPlan => ({
  vault: 'Garden Vault',
  folders: [
    { key: 'obsidian:', name: 'Garden Vault', parent: null },
    { key: 'obsidian:Books', name: 'Books', parent: 'obsidian:' },
  ],
  notes: [
    {
      id: '01JBNOTE0000000000000000A1',
      path: 'Books/Overstory.md',
      folder: 'obsidian:Books',
      title: 'The Overstory',
      created: Date.parse('2025-03-14T12:00:00Z'),
      body: parseMarkdown('A novel about [[Home]].\n', {
        links: { resolve: () => '01JBNOTE0000000000000000A2', linkText: () => null },
      }).doc,
      tags: ['book'],
      properties: [
        { name: 'rating', value: 4.5 },
        { name: 'reviewed', value: null, type: 'checkbox' },
      ],
      description: 'Trees.',
    },
  ],
  files: new Map([['attachments/' + 'a'.repeat(64) + '.png', new Uint8Array([1, 2])]]),
  leftOut: [],
  skipped: 0,
  unresolved: 0,
});

describe('obsidianBundle', () => {
  it('builds each note new, as planned, remembering where it came from', () => {
    const bundle = obsidianBundle(plan());
    expect(bundle.folders).toEqual([
      { id: 'obsidian:', name: 'Garden Vault', parent: null, sortMode: 'manual' },
      { id: 'obsidian:Books', name: 'Books', parent: 'obsidian:', sortMode: 'manual' },
    ]);
    expect(Object.keys(bundle.files)).toEqual(['attachments/' + 'a'.repeat(64) + '.png']);
    const [note] = bundle.notes;
    expect(note).toMatchObject({
      id: '01JBNOTE0000000000000000A1',
      title: 'The Overstory',
      parent: 'obsidian:Books',
      fresh: true,
    });
    const doc = new Y.Doc();
    Y.applyUpdate(doc, note!.state);
    expect(readTitle(doc)).toBe('The Overstory');
    expect(doc.get('meta').getAttr('id')).toBe('01JBNOTE0000000000000000A1');
    expect(new Date(String(doc.get('meta').getAttr('created'))).getTime()).toBe(
      Date.parse('2025-03-14T12:00:00Z'),
    );
    expect(frontmatterTags(doc)).toEqual(['book']);
    expect(readDescription(doc)).toBe('Trees.');
    expect(readProperties(doc)).toEqual([
      { name: 'rating', value: 4.5 },
      { name: 'reviewed', value: null, type: 'checkbox' },
    ]);
    expect(readObsidianSource(doc)).toEqual({ vault: 'Garden Vault', path: 'Books/Overstory.md' });
    expect(bodyMarkdown(doc)).toBe('A novel about [[Home]].\n');
    expect(JSON.stringify(doc.get('prosemirror').toJSON())).toContain('01JBNOTE0000000000000000A2');
    doc.destroy();
  });

  it('a note made in Penmoss has no source', () => {
    expect(readObsidianSource(new Y.Doc())).toBeNull();
  });
});
