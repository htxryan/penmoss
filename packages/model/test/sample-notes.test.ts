import * as Core from '@penmoss/core';
import { extractLinks, type DocJson } from '@penmoss/core/links';
import * as Y from '@y/y';
import { describe, expect, it } from 'vitest';
import { readThreads } from '../src/comments';
import { attachmentFiles, bodyMarkdown, noteBody } from '../src/markdown';
import { readIdentity, readTitle } from '../src/note';
import {
  SAMPLE_COMMENT,
  SAMPLE_COMMENT_AUTHOR,
  SAMPLE_COMMENT_QUOTE,
  SAMPLE_DRAWING_SCENE,
  SAMPLE_DRAWING_SVG,
  SAMPLE_GARDEN_TITLE,
  SAMPLE_GUIDE_TITLE,
  sampleNotes,
  type SamplePlatform,
} from '../src/sample-notes';

const SVG = `attachments/${'a'.repeat(64)}.svg`;
const SCENE = `attachments/${'b'.repeat(64)}.excalidraw`;
const IDS = {
  guide: '01JSAMPLEGUIDE0000000000000',
  garden: '01JSAMPLEGARDEN000000000000',
  thread: '01JSAMPLETHREAD000000000000',
  comment: '01JSAMPLECOMMENT00000000000',
};

function make(platform: SamplePlatform) {
  return sampleNotes(Core, {
    platform,
    created: '2026-11-30T09:00:00-06:00',
    at: 1_764_514_800_000,
    ids: IDS,
    drawing: { svg: SVG, scene: SCENE },
  }).map((note) => {
    const doc = new Y.Doc();
    Y.applyUpdate(doc, note.update);
    return { note, doc };
  });
}

describe('PEN-211: the sample notes a first notebook starts with', () => {
  it('are the guide, then the garden note, each with its id and title', () => {
    const [guide, garden] = make('mac');
    expect(guide!.note.id).toBe(IDS.guide);
    expect(readTitle(guide!.doc)).toBe(SAMPLE_GUIDE_TITLE);
    expect(readIdentity(guide!.doc)).toMatchObject({ id: IDS.guide, kind: 'note' });
    expect(garden!.note.id).toBe(IDS.garden);
    expect(readTitle(garden!.doc)).toBe(SAMPLE_GARDEN_TITLE);
  });

  it('link to each other by id, so each is the other’s backlink', () => {
    const [guide, garden] = make('mac');
    const targets = (doc: Y.Doc) =>
      extractLinks(noteBody(doc)!.toJSON() as DocJson).map((link) => link.noteId);
    expect(targets(guide!.doc)).toEqual([IDS.garden]);
    expect(targets(garden!.doc)).toEqual([IDS.guide]);
  });

  it('give the guide a checklist and one open comment thread on its comment line, from Penmoss', () => {
    const [guide] = make('android');
    const markdown = bodyMarkdown(guide!.doc);
    expect(markdown.match(/^- \[ \] /gm)).toHaveLength(4);
    const threads = readThreads(guide!.doc);
    expect(threads).toHaveLength(1);
    expect(threads[0]).toMatchObject({
      id: IDS.thread,
      quote: SAMPLE_COMMENT_QUOTE,
      status: 'open',
      author: SAMPLE_COMMENT_AUTHOR,
    });
    expect(threads[0]!.comments.map((comment) => comment.body)).toEqual([SAMPLE_COMMENT]);
  });

  it('give the garden note the drawing, at the paths its files were stored at, and a tag', () => {
    const [, garden] = make('mac');
    expect(bodyMarkdown(garden!.doc)).toContain(`[![Excalidraw Diagram](${SVG})](${SCENE})`);
    expect(
      attachmentFiles(noteBody(garden!.doc)!)
        .map((file) => file.ext)
        .sort(),
    ).toEqual(['excalidraw', 'svg']);
    expect(bodyMarkdown(garden!.doc)).toMatch(/#garden/);
  });

  it('name each client’s own keys and buttons', () => {
    const mac = bodyMarkdown(make('mac')[0]!.doc);
    const android = bodyMarkdown(make('android')[0]!.doc);
    expect(mac).toContain('⌘D');
    expect(mac).toContain('this Mac');
    expect(android).not.toMatch(/[⌘⌥⇧]/);
    expect(android).toContain('this phone');
    expect(android).toContain('**Today** on the home screen');
  });

  it('carry a drawing Excalidraw opens, and its picture', () => {
    const scene = JSON.parse(SAMPLE_DRAWING_SCENE) as { type: string; elements: unknown[] };
    expect(scene.type).toBe('excalidraw');
    expect(scene.elements.length).toBeGreaterThan(0);
    expect(SAMPLE_DRAWING_SVG).toMatch(/^<svg[^>]* xmlns="http:\/\/www\.w3\.org\/2000\/svg"/);
  });
});
