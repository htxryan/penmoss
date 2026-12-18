import type { LinkResolver } from '@penmoss/core';
import { TEMPLATE_FOLDER_PROPERTY } from '@penmoss/core/templates';
import * as Y from '@y/y';
import { describe, expect, it } from 'vitest';
import { bodyMarkdown, noteBody } from '../src/markdown';
import { mergeNoteInto, retargetLinks } from '../src/note-composer';
import { initNote } from '../src/note';
import { readProperties, readProperty, setProperty } from '../src/properties';
import { frontmatterTags, setFrontmatterTag } from '../src/tags';
import {
  applyTemplateToNote,
  CURSOR_MARK,
  readTemplate,
  takeCursorMark,
  templateBody,
} from '../src/templates';

const titles = new Map([
  ['01SYNC', 'Sync Design'],
  ['01MEET', 'Meeting Notes'],
  ['01ROAD', 'Roadmap'],
]);
const links: LinkResolver = {
  resolve: (target) => [...titles].find(([, title]) => title === target)?.[0] ?? null,
  linkText: (id) => titles.get(id) ?? null,
};

function note(id: string, markdown = '', title = titles.get(id) ?? ''): Y.Doc {
  const doc = new Y.Doc();
  initNote(doc, { id, created: '2026-12-17T10:00:00-06:00', kind: 'note' }, title);
  const body = templateBody(markdown, links);
  if (body) applyTemplateToNote(doc, markdown, { tags: [], properties: [] }, links);
  return doc;
}

const text = (doc: Y.Doc) => bodyMarkdown(doc).trim();
const linkIds = (doc: Y.Doc) => {
  const ids: string[] = [];
  noteBody(doc)?.descendants((node) => {
    if (node.type.name === 'wikilink' || node.type.name === 'embed') {
      ids.push(`${String(node.attrs['noteId'])}:${String(node.attrs['target'])}`);
    }
  });
  return ids;
};

describe('templates (PEN-363)', () => {
  it('reads a template’s text, tags and properties, but not its Template Folder', () => {
    const template = note('01TMPL', '## Agenda\n\nSee [[Sync Design]]', 'Meeting {{date}}');
    setFrontmatterTag(template, 'meeting', true);
    setProperty(template, 'Status', 'Open');
    setProperty(template, TEMPLATE_FOLDER_PROPERTY, 'Work/Meetings');
    const read = readTemplate(template);
    expect(read.title).toBe('Meeting {{date}}');
    expect(read.markdown.trim()).toBe('## Agenda\n\nSee [[Sync Design]]');
    expect(read.tags).toEqual(['meeting']);
    expect(read.properties.map((p) => p.name)).toEqual(['Status']);
  });

  it('puts a filled template in a new note, keeping links and merging tags and properties', () => {
    const doc = note('01NEW1');
    setProperty(doc, 'Status', 'Doing');
    setFrontmatterTag(doc, 'work', true);
    applyTemplateToNote(
      doc,
      '## Agenda\n\nWith [[Sync Design]]',
      {
        tags: ['meeting', 'work'],
        properties: [
          { name: 'Status', value: 'Open' },
          { name: 'Owner', value: 'Ryan' },
        ],
      },
      links,
    );
    expect(text(doc)).toBe('## Agenda\n\nWith [[Sync Design]]');
    expect(linkIds(doc)).toEqual(['01SYNC:Sync Design']);
    expect(frontmatterTags(doc).sort()).toEqual(['meeting', 'work']);
    expect(readProperty(doc, 'Status')).toBe('Doing');
    expect(readProperty(doc, 'Owner')).toBe('Ryan');
  });

  it('takes the cursor mark out and says where it was', () => {
    const body = templateBody(`## Notes\n\nFirst ${CURSOR_MARK}point${CURSOR_MARK}`, links)!;
    const taken = takeCursorMark(body);
    expect(taken.body.textContent).toBe('NotesFirst point');
    // The heading spans 0 to 7; the paragraph's text starts at 8, so after "First " is 14.
    expect(taken.at).toBe(14);
    expect(taken.body.resolve(taken.at!).parent.type.name).toBe('paragraph');
    expect(takeCursorMark(templateBody('No mark', links)!).at).toBeNull();
  });

  it('reports the cursor position of a new note', () => {
    const doc = note('01NEW2');
    const { cursor } = applyTemplateToNote(
      doc,
      `Hello ${CURSOR_MARK}`,
      { tags: [], properties: [] },
      links,
    );
    expect(cursor).toBe(7);
    expect(text(doc)).toBe('Hello');
  });
});

describe('Note Composer: merge (PEN-373)', () => {
  it('appends or prepends the text and merges tags and properties, the target winning', () => {
    const target = note('01SYNC', 'Target text');
    setProperty(target, 'Status', 'Open');
    const source = note('01MEET', 'Source text');
    setProperty(source, 'Status', 'Done');
    setProperty(source, 'Owner', 'Sam');
    setFrontmatterTag(source, 'meeting', true);
    mergeNoteInto(target, source, 'end');
    expect(text(target)).toBe('Target text\n\nSource text');
    expect(readProperty(target, 'Status')).toBe('Open');
    expect(readProperty(target, 'Owner')).toBe('Sam');
    expect(frontmatterTags(target)).toEqual(['meeting']);
    expect(readProperties(source)).toHaveLength(2);

    const other = note('01ROAD', 'Road');
    mergeNoteInto(other, note('01MEET', 'First'), 'start');
    expect(text(other)).toBe('First\n\nRoad');
  });

  it('merges into an empty note without an empty first paragraph', () => {
    const empty = note('01ROAD');
    mergeNoteInto(empty, note('01MEET', 'Only text'));
    expect(text(empty)).toBe('Only text');
  });

  it('points every link and embed at the merged note to the note it went into', () => {
    const doc = note(
      '01ROAD',
      'See [[Meeting Notes#Agenda|the agenda]] and [[Sync Design]]\n\n![[Meeting Notes]]',
    );
    expect(retargetLinks(doc, '01MEET', '01SYNC', 'Sync Design')).toBe(true);
    expect(linkIds(doc)).toEqual([
      '01SYNC:Sync Design',
      '01SYNC:Sync Design',
      '01SYNC:Sync Design',
    ]);
    expect(text(doc)).toBe(
      'See [[Sync Design#Agenda|the agenda]] and [[Sync Design]]\n\n![[Sync Design]]',
    );
    expect(retargetLinks(doc, '01MEET', '01SYNC', 'Sync Design')).toBe(false);
  });
});
