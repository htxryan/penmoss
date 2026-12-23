import type { JSONContent } from '@tiptap/core';
import { DEFAULT_FIND_OPTIONS, type FindOptions } from '@penmoss/core/find';
import { describe, expect, it } from 'vitest';
import { EDITOR_COMMANDS } from '../src/commands';
import {
  canReplace,
  closeFind,
  findReplace,
  findReplaceAll,
  findStateOf,
  findStep,
  replaceableMatches,
  setFindQuery,
} from '../src/extensions/find';
import { foldables, foldKey, setFolded } from '../src/extensions/fold';
import { openEditor, paragraph, select } from './support/editor';

type Collab = ReturnType<typeof openEditor>;

const options = (overrides: Partial<FindOptions> = {}): FindOptions => ({
  ...DEFAULT_FIND_OPTIONS,
  ...overrides,
});

const heading = (level: number, text: string): JSONContent => ({
  type: 'heading',
  attrs: { level },
  content: [{ type: 'text', text }],
});

const NOTE: JSONContent[] = [
  heading(2, 'Tomatoes'),
  paragraph('Plant the tomatoes in May. Tomatoes like sun.'),
  {
    type: 'paragraph',
    content: [
      { type: 'text', text: 'Bold ' },
      { type: 'text', text: 'toma', marks: [{ type: 'bold' }] },
      { type: 'text', text: 'toes split' },
    ],
  },
  { type: 'codeBlock', attrs: { language: null }, content: [{ type: 'text', text: 'tomato = 1' }] },
  {
    type: 'table',
    content: [
      {
        type: 'tableRow',
        content: [{ type: 'tableHeader', content: [{ type: 'text', text: 'Crop' }] }],
      },
      {
        type: 'tableRow',
        content: [{ type: 'tableCell', content: [{ type: 'text', text: 'Tomato' }] }],
      },
    ],
  },
];

const selected = (collab: Collab) => {
  const { from, to } = collab.editor.state.selection;
  return collab.editor.state.doc.textBetween(from, to);
};

const texts = (collab: Collab) => {
  const out: string[] = [];
  collab.editor.state.doc.descendants((node) => {
    if (node.isTextblock) out.push(node.textContent);
    return !node.isTextblock;
  });
  return out;
};

const marks = (collab: Collab) =>
  [...collab.editor.view.dom.querySelectorAll('.pm-find-match')].map((el) => el.textContent);

describe('find in the note', () => {
  it('marks every match across marks, code and cells, and selects the first after the caret', () => {
    const collab = openEditor(NOTE);
    select(collab.editor.view, 3);
    const state = setFindQuery(collab.editor.view, 'tomato', options());
    expect(state.matches).toHaveLength(6);
    // Across the bold mark: one match, drawn over both pieces.
    expect(marks(collab)).toContain('toma');
    expect(marks(collab)).toContain('to');
    expect(collab.editor.view.dom.querySelectorAll('.pm-find-current')).toHaveLength(1);
    // From the caret inside the heading: the next match is in the paragraph.
    expect(state.current).toBe(1);
    expect(selected(collab)).toBe('tomato');
  });

  it('steps forward and back, wrapping', () => {
    const collab = openEditor(NOTE);
    setFindQuery(collab.editor.view, 'tomato', options({ matchCase: true }));
    expect(findStateOf(collab.editor.state).matches).toHaveLength(3);
    expect(findStateOf(collab.editor.state).current).toBe(0);
    expect(findStep(collab.editor.view, 1)).toBe(true);
    expect(findStateOf(collab.editor.state).current).toBe(1);
    expect(findStep(collab.editor.view, 1)).toBe(true);
    expect(findStep(collab.editor.view, 1)).toBe(true);
    expect(findStateOf(collab.editor.state).current).toBe(0);
    expect(findStep(collab.editor.view, -1)).toBe(true);
    expect(findStateOf(collab.editor.state).current).toBe(2);
    expect(selected(collab)).toBe('tomato');
  });

  it('never matches across an embedded item, or between blocks', () => {
    const collab = openEditor([
      {
        type: 'paragraph',
        content: [
          { type: 'text', text: 'a ' },
          { type: 'inlineMath', attrs: { latex: 'x' } },
          { type: 'text', text: ' b' },
        ],
      },
      paragraph('end'),
      paragraph('start'),
    ]);
    expect(setFindQuery(collab.editor.view, 'a . b', options({ regex: true })).matches).toEqual([]);
    expect(
      setFindQuery(collab.editor.view, 'end\\s*start', options({ regex: true })).matches,
    ).toEqual([]);
    expect(setFindQuery(collab.editor.view, 'b', options()).matches).toHaveLength(1);
  });

  it('finds a link by the title it shows, whole, and Replace passes over it', () => {
    const link = (attrs: Record<string, unknown>): JSONContent => ({
      type: 'wikilink',
      attrs: { noteId: null, target: 'Dune', heading: null, alias: null, ...attrs },
    });
    const collab = openEditor([
      {
        type: 'paragraph',
        content: [
          { type: 'text', text: 'Read ' },
          link({}),
          { type: 'text', text: ' and dune grass, ' },
          link({ alias: 'the dune book' }),
          { type: 'text', text: '; dune1' },
        ],
      },
    ]);
    const { view } = collab.editor;
    const found = setFindQuery(view, 'dune', options());
    expect(found.matches.map(({ from, to, fixed }) => [from, to, fixed])).toEqual([
      [6, 7, true],
      [12, 16, false],
      [24, 25, true],
      [27, 31, false],
    ]);
    expect(setFindQuery(view, 'read dune and', options()).matches).toHaveLength(1);
    // One in a link: on to the next, nothing changed. Then the words around the links.
    setFindQuery(view, '(dune)(\\d?)', options({ regex: true }));
    expect(replaceableMatches(collab.editor.state)).toBe(2);
    select(view, 1);
    setFindQuery(view, '(dune)(\\d?)', options({ regex: true }));
    expect(findReplaceAll(view, 'sand$2')).toBe(2);
    expect(collab.editor.state.doc.textContent).toBe('Read  and sand grass, ; sand1');
    expect(findStateOf(collab.editor.state).matches).toHaveLength(2);
    const before = collab.editor.state.doc;
    expect(findReplace(view, 'x')).toBe(false);
    expect(collab.editor.state.doc.eq(before)).toBe(true);
  });

  it('follows edits made after searching, keeping the current match', () => {
    const collab = openEditor([paragraph('one two one two one')]);
    setFindQuery(collab.editor.view, 'one', options());
    findStep(collab.editor.view, 1);
    expect(findStateOf(collab.editor.state).current).toBe(1);
    // Someone types "one " at the start: there is one more, and the current one is still the middle one.
    collab.editor.view.dispatch(collab.editor.state.tr.insertText('one ', 1));
    expect(findStateOf(collab.editor.state).matches).toHaveLength(4);
    expect(findStateOf(collab.editor.state).current).toBe(2);
  });

  it('says when a pattern is not valid, and finds nothing for an empty query', () => {
    const collab = openEditor(NOTE);
    expect(setFindQuery(collab.editor.view, '(', options({ regex: true })).pattern).toBe('invalid');
    expect(setFindQuery(collab.editor.view, '', options()).pattern).toBe('empty');
    expect(marks(collab)).toEqual([]);
  });

  it('closing clears the marks and leaves the current match selected', () => {
    const collab = openEditor(NOTE);
    setFindQuery(collab.editor.view, 'sun', options());
    closeFind(collab.editor.view);
    expect(marks(collab)).toEqual([]);
    expect(findStateOf(collab.editor.state).active).toBe(false);
    expect(selected(collab)).toBe('sun');
  });

  it('opens a fold hiding the match it goes to', () => {
    const collab = openEditor([heading(2, 'Garden'), paragraph('the hidden word')]);
    const garden = foldables(collab.editor.state.doc)[0]!;
    setFolded(collab.editor.view, [garden.pos], true);
    expect(foldKey.getState(collab.editor.state)!.folded).toHaveLength(1);
    setFindQuery(collab.editor.view, 'hidden', options());
    expect(foldKey.getState(collab.editor.state)!.folded).toHaveLength(0);
    expect(selected(collab)).toBe('hidden');
  });
});

describe('replace', () => {
  it('replaces the current match, keeping its marks, and goes to the next', () => {
    const collab = openEditor(NOTE);
    setFindQuery(collab.editor.view, 'tomatoes', options());
    expect(findStateOf(collab.editor.state).matches).toHaveLength(4);
    expect(findReplace(collab.editor.view, 'peppers')).toBe(true);
    expect(texts(collab)[0]).toBe('peppers');
    expect(findStateOf(collab.editor.state).matches).toHaveLength(3);
    expect(findStateOf(collab.editor.state).current).toBe(0);
    expect(selected(collab)).toBe('tomatoes');
  });

  it('Replace All is one undo step, with regular expression groups', () => {
    const collab = openEditor([paragraph('ann@home, bob@work'), paragraph('cat@sea')]);
    setFindQuery(collab.editor.view, '(\\w+)@(\\w+)', options({ regex: true }));
    expect(findReplaceAll(collab.editor.view, '$2/$1')).toBe(3);
    expect(texts(collab)).toEqual(['home/ann, work/bob', 'sea/cat']);
    expect(findStateOf(collab.editor.state).matches).toHaveLength(0);
    EDITOR_COMMANDS.find((each) => each.id === 'editor.undo')!.run({ editor: collab.editor });
    expect(texts(collab)).toEqual(['ann@home, bob@work', 'cat@sea']);
  });

  it('deletes matches when the replacement is empty', () => {
    const collab = openEditor([paragraph('a-b-c')]);
    setFindQuery(collab.editor.view, '-', options());
    findReplaceAll(collab.editor.view, '');
    expect(texts(collab)).toEqual(['abc']);
  });

  it('is not offered in a note that cannot be edited', () => {
    const collab = openEditor([paragraph('x x')]);
    collab.editor.setEditable(false);
    setFindQuery(collab.editor.view, 'x', options());
    expect(canReplace(collab.editor.view)).toBe(false);
    expect(findReplace(collab.editor.view, 'y')).toBe(false);
    expect(findReplaceAll(collab.editor.view, 'y')).toBe(0);
    expect(texts(collab)).toEqual(['x x']);
  });
});
