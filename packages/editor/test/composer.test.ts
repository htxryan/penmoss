/**
 * Templates and Note Composer in the editor (PEN-363, PEN-373): a template put in at the caret,
 * what Extract takes and leaves behind, and Outgoing Links' Link for unlinked mentions. Each is
 * one transaction, so one undo step.
 */
import { parseMarkdown, serializeMarkdown } from '@penmoss/core';
import { TextSelection } from '@tiptap/pm/state';
import { mentionPattern } from '@penmoss/core/whole-word';
import { yUndoPluginKey } from '@y/prosemirror';
import { describe, expect, it } from 'vitest';
import {
  countMentions,
  CURSOR_MARK,
  extractedBody,
  extractTarget,
  insertTemplate,
  linkMentions,
  mentionMatcher,
  MentionNames,
  outgoingOf,
  replaceExtracted,
} from '../src/composer';
import { markdownOf as clipboardMarkdown } from './support/clipboard';
import { openEditor } from './support/editor';

const json = (markdown: string) =>
  (parseMarkdown(markdown) as unknown as { doc: { toJSON(): { content: [] } } }).doc.toJSON();

function open(markdown: string) {
  const collab = openEditor(json(markdown).content);
  // What was there is a step of its own: undo takes back only what the test does.
  yUndoPluginKey.getState(collab.editor.state)?.undoManager.stopCapturing();
  return collab;
}

type Collab = ReturnType<typeof open>;

/** Puts the caret just after `text`'s first character, or selects `text` whole. */
function at(collab: Collab, text: string, select = false) {
  const { state } = collab.editor.view;
  let found = -1;
  state.doc.descendants((node, pos) => {
    if (found === -1 && node.isText && node.text?.includes(text)) {
      found = pos + node.text.indexOf(text);
    }
  });
  if (found === -1) throw new Error(`no ${text}`);
  const selection = select
    ? TextSelection.create(state.doc, found, found + text.length)
    : TextSelection.create(state.doc, found + 1);
  collab.editor.view.dispatch(state.tr.setSelection(selection));
}

const markdownOf = (collab: Collab) => clipboardMarkdown(collab);
const canon = (markdown: string) => serializeMarkdown(parseMarkdown(markdown));

describe('Insert Template (PEN-363)', () => {
  it('puts the template in at the caret, its first paragraph joining the line', () => {
    const collab = open('Before\n\nAfter');
    at(collab, 'Before');
    collab.editor.view.dispatch(
      collab.editor.state.tr.setSelection(TextSelection.create(collab.editor.state.doc, 7)),
    );
    expect(insertTemplate(collab.editor, json('with template\n\n## Agenda'))).toBe(true);
    expect(markdownOf(collab)).toBe(canon('Beforewith template\n\n## Agenda\n\nAfter'));
  });

  it('puts the caret where {{cursor}} was and leaves no mark behind', () => {
    const collab = open('Start');
    collab.editor.view.dispatch(
      collab.editor.state.tr.setSelection(TextSelection.create(collab.editor.state.doc, 6)),
    );
    insertTemplate(collab.editor, json(`\n\n## Notes\n\n- ${CURSOR_MARK}\n- Second`));
    expect(markdownOf(collab)).not.toContain(CURSOR_MARK);
    const { $from } = collab.editor.state.selection;
    expect($from.parent.type.name).toBe('paragraph');
    expect($from.node($from.depth - 1).type.name).toBe('listItem');
    expect($from.parent.textContent).toBe('');
  });

  it('is one undo step', () => {
    const collab = open('Text');
    insertTemplate(collab.editor, json('More'));
    collab.undo();
    expect(markdownOf(collab)).toBe(canon('Text'));
  });
});

describe('Extract to New Note (PEN-373)', () => {
  it('takes the selection, titled by its first line', () => {
    const collab = open('Keep\n\nMove this line\n\nAnd this\n\nKeep too');
    const { state } = collab.editor;
    let from = 0;
    let to = 0;
    state.doc.descendants((node, pos) => {
      if (node.isText && node.text === 'Move this line') from = pos;
      if (node.isText && node.text === 'And this') to = pos + node.nodeSize;
    });
    collab.editor.view.dispatch(state.tr.setSelection(TextSelection.create(state.doc, from, to)));
    const target = extractTarget(collab.editor.state)!;
    expect(target).toMatchObject({ kind: 'selection', title: 'Move this line' });
    const body = extractedBody(collab.editor.state, target) as { content: { type: string }[] };
    expect(body.content.map((node) => node.type)).toEqual(['paragraph', 'paragraph']);
  });

  it('takes the heading’s section with no selection, up to the next heading of its level', () => {
    const collab = open(
      '# Top\n\n## Retries\n\nBack off\n\n### Detail\n\nMore\n\n## Next\n\nLater',
    );
    at(collab, 'Back off');
    const target = extractTarget(collab.editor.state)!;
    expect(target).toMatchObject({ kind: 'section', title: 'Retries' });
    expect(collab.editor.state.doc.textBetween(target.from, target.to, '|')).toBe(
      'Retries|Back off|Detail|More',
    );
  });

  it('has nothing to take above the first heading or in code', () => {
    const collab = open('No heading here');
    at(collab, 'heading');
    expect(extractTarget(collab.editor.state)).toBeNull();
    const code = open('```\ncode here\n```');
    at(code, 'code', true);
    expect(extractTarget(code.editor.state)).toBeNull();
  });

  it('leaves a link, an embed or nothing in its place, as one undo step', () => {
    const note = { id: '01NEW', title: 'Retries' };
    const linked = open('Intro\n\n## Retries\n\nBack off\n\n## Next');
    at(linked, 'Back off');
    replaceExtracted(linked.editor, extractTarget(linked.editor.state)!, note, 'link');
    expect(markdownOf(linked)).toBe(canon('Intro\n\n[[Retries]]\n\n## Next'));
    linked.undo();
    expect(markdownOf(linked)).toBe(canon('Intro\n\n## Retries\n\nBack off\n\n## Next'));

    const embedded = open('Intro\n\n## Retries\n\nBack off');
    at(embedded, 'Back off');
    replaceExtracted(embedded.editor, extractTarget(embedded.editor.state)!, note, 'embed');
    expect(markdownOf(embedded)).toBe(canon('Intro\n\n![[Retries]]'));

    const words = open('Say the long part here');
    at(words, 'long part', true);
    replaceExtracted(words.editor, extractTarget(words.editor.state)!, note, 'link');
    expect(markdownOf(words)).toBe(canon('Say the [[Retries]] here'));

    const gone = open('Keep\n\nDrop me');
    at(gone, 'Drop me', true);
    replaceExtracted(gone.editor, extractTarget(gone.editor.state)!, note, 'nothing');
    expect(markdownOf(gone).trim()).toBe('Keep');
  });
});

describe('Extract to New Note and footnotes', () => {
  const note = { id: '01NEW', title: 'Beds' };
  const extract = (markdown: string, text: string) => {
    const collab = open(markdown);
    at(collab, text);
    const target = extractTarget(collab.editor.state)!;
    const body = extractedBody(collab.editor.state, target);
    replaceExtracted(collab.editor, target, note, 'link');
    const doc = collab.editor.schema.nodeFromJSON(body);
    return {
      collab,
      left: markdownOf(collab),
      made: serializeMarkdown({ frontmatter: null, doc }),
    };
  };

  it('keeps a definition the rest of the note refers to, when the section taken holds it', () => {
    const { collab, left, made } = extract(
      'Intro[^1]\n\n## Beds\n\nDig[^1]\n\n[^1]: The source\n\n## Next\n\nEnd',
      'Dig',
    );
    expect(left).toBe(canon('Intro[^1]\n\n[[Beds]]\n\n## Next\n\nEnd\n\n[^1]: The source'));
    expect(canon(made)).toBe(canon('## Beds\n\nDig[^1]\n\n[^1]: The source'));
    collab.undo();
    expect(markdownOf(collab)).toBe(
      canon('Intro[^1]\n\n## Beds\n\nDig[^1]\n\n[^1]: The source\n\n## Next\n\nEnd'),
    );
  });

  it('takes along the definitions the section refers to, and leaves those of the rest', () => {
    const { left, made } = extract(
      'Intro[^a]\n\n## Beds\n\nDig[^b] and[^a]\n\n## Next\n\nEnd\n\n[^a]: Both\n\n[^b]: Only here\n\n[^c]: Unused',
      'Dig',
    );
    expect(left).toBe(
      canon('Intro[^a]\n\n[[Beds]]\n\n## Next\n\nEnd\n\n[^a]: Both\n\n[^c]: Unused'),
    );
    expect(canon(made)).toBe(canon('## Beds\n\nDig[^b] and[^a]\n\n[^a]: Both\n\n[^b]: Only here'));
  });
});

describe('Outgoing Links: Link (PEN-373)', () => {
  const sync = { id: '01SYNC', title: 'Sync Design', names: ['sync plan'] };

  it('counts and links every whole-word mention, keeping other spellings as the alias', () => {
    const collab = open(
      'Read sync design first. The Sync Design and the Sync Plan.\n\nNot syncdesign or `Sync Design`.',
    );
    expect(countMentions(collab.editor.state.doc, sync)).toBe(3);
    expect(linkMentions(collab.editor, sync)).toBe(3);
    expect(markdownOf(collab)).toBe(
      canon(
        'Read [[Sync Design|sync design]] first. The [[Sync Design]] and the [[Sync Design|Sync Plan]].\n\nNot syncdesign or `Sync Design`.',
      ),
    );
    expect(countMentions(collab.editor.state.doc, sync)).toBe(0);
    collab.undo();
    expect(countMentions(collab.editor.state.doc, sync)).toBe(3);
  });

  it('does not match note titles inside underscore-joined identifiers (A1975)', () => {
    const plan = { id: '01PLAN', title: 'Plan', names: ['my_Plan'] };
    const collab = open('Check my_Plan and Plan_v2 and other_my_Plan, then Plan.');
    expect(countMentions(collab.editor.state.doc, plan)).toBe(2);
    const out = outgoingOf(collab.editor.state.doc, 'self', mentionMatcher([plan]));
    expect(out.mentions).toEqual([{ id: '01PLAN', title: 'Plan', count: 2 }]);
    expect(linkMentions(collab.editor, plan)).toBe(2);
    expect(markdownOf(collab)).toBe(
      canon('Check [[Plan|my_Plan]] and Plan_v2 and other_my_Plan, then [[Plan]].'),
    );
  });
});

describe('Outgoing Links (PEN-373)', () => {
  const notes = [
    { id: 'self', title: 'Weekly Review', names: [] },
    { id: 'sync', title: 'Sync Design', names: ['Sync Plan'] },
    { id: 'road', title: 'Roadmap', names: [] },
    { id: 'cap', title: 'Quick Capture', names: [] },
  ];

  it('lists links in order, unresolved ones too, then mentions most named first', () => {
    const collab = open(
      'See [[Roadmap]] and [[Release Checklist]], then [[Roadmap]] again.\n\n' +
        'Quick capture, quick capture, the sync plan, Weekly Review and `Quick Capture`.',
    );
    const out = outgoingOf(collab.editor.state.doc, 'self', mentionMatcher(notes));
    expect(out.links.map((link) => [link.target, link.count])).toEqual([
      ['Roadmap', 2],
      ['Release Checklist', 1],
    ]);
    expect(out.mentions).toEqual([
      { id: 'cap', title: 'Quick Capture', count: 2 },
      { id: 'sync', title: 'Sync Design', count: 1 },
    ]);
  });

  it('finds what one pattern of every name finds, whatever the names begin with', () => {
    const titles = [
      'Penmoss',
      'Penmoss Plan',
      '(Draft) Budget',
      '#1 Garden',
      '_private notes',
      'straße',
      'Σίσυφος',
      'C++',
      '2026-12-23',
      '日本 旅行',
      'Café au lait',
      'plan b',
      'Unnamed Here',
    ];
    const text =
      'PENMOSS plan and penmoss, the (draft) budget; #1 garden, _Private Notes, STRASSE and Straße. ' +
      'ΣΊΣΥΦΟΣ pushes c++ on 2026-12-23 to 日本 旅行. CAFÉ AU LAIT, plan bee, Plan B. my_penmoss.';
    const every = mentionPattern(titles, 'giu')!;
    const expected = new Map<string, number>();
    for (const [found] of text.matchAll(every)) {
      const title = titles.find((each) => each.toLocaleLowerCase() === found.toLocaleLowerCase())!;
      expected.set(title, (expected.get(title) ?? 0) + 1);
    }
    expect(expected.size).toBeGreaterThan(9);
    const collab = open('x');
    const { state, view } = collab.editor;
    view.dispatch(state.tr.insertText(text, 1, 2));
    const out = outgoingOf(
      collab.editor.state.doc,
      'self',
      mentionMatcher(titles.map((title) => ({ id: title, title, names: [] }))),
    );
    expect(new Map(out.mentions.map(({ title, count }) => [title, count]))).toEqual(expected);
  });

  it('keeps its names as notes come, go and are renamed as if made afresh', () => {
    const words = ['Plan', 'Moss', 'the', 'Budget', 'v2'];
    let seed = 7;
    const pick = (count: number) => {
      seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648;
      return Math.floor(seed / 65_536) % count;
    };
    const title = () =>
      Array.from({ length: 1 + pick(3) }, () => words[pick(words.length)]).join(' ');
    const collab = open('The plan: moss budget V2, plan plan, the the moss. Budget plan v2!');
    const { doc } = collab.editor.state;
    const kept = new MentionNames();
    const notes = new Map<string, { id: string; title: string; names: string[] }>();
    for (let step = 0; step < 200; step++) {
      const id = `n${pick(20)}`;
      const before = notes.get(id);
      const next = pick(3) === 0 ? null : { id, title: title(), names: pick(2) ? [title()] : [] };
      if (next) notes.set(id, next);
      else notes.delete(id);
      const matcher = kept.change(next ? [next] : [], before ? [before] : []);
      const sorted = (each: ReturnType<typeof outgoingOf>) =>
        [...each.mentions].sort((a, b) => (a.id < b.id ? -1 : 1));
      expect(sorted(outgoingOf(doc, 'self', matcher))).toEqual(
        sorted(outgoingOf(doc, 'self', mentionMatcher([...notes.values()]))),
      );
    }
    expect(notes.size).toBeGreaterThan(5);
  });

  it('leaves out notes it already links to', () => {
    const collab = open('Roadmap and Sync Design.');
    const doc = collab.editor.state.doc;
    let at = -1;
    doc.descendants((node, pos) => {
      if (at === -1 && node.isText) at = pos;
    });
    collab.editor.view.dispatch(
      collab.editor.state.tr.replaceWith(
        at,
        at + 'Roadmap'.length,
        collab.editor.schema.nodes['wikilink']!.create({
          noteId: 'road',
          target: 'Roadmap',
          heading: null,
          alias: null,
        }),
      ),
    );
    const out = outgoingOf(collab.editor.state.doc, 'self', mentionMatcher(notes));
    expect(out.links).toEqual([{ noteId: 'road', target: 'Roadmap', count: 1 }]);
    expect(out.mentions.map((mention) => mention.id)).toEqual(['sync']);
  });
});
