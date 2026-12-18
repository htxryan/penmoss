import type { JSONContent } from '@tiptap/core';
import { TextSelection } from '@tiptap/pm/state';
import { describe, expect, it } from 'vitest';
import { memoryFoldState, type FoldState } from '../src/extensions/callout';
import { moveSelectedBlock } from '../src/extensions/block-move';
import {
  foldables,
  foldAtSelection,
  foldKey,
  isFoldHidden,
  revealPosition,
  setAllFolded,
  setFolded,
  unfoldAtSelection,
} from '../src/extensions/fold';
import { EDITOR_COMMANDS } from '../src/commands';
import { openEditor, paragraph, press, select, type } from './support/editor';

type Collab = ReturnType<typeof openEditor>;

const heading = (level: number, text: string): JSONContent => ({
  type: 'heading',
  attrs: { level },
  content: [{ type: 'text', text }],
});
const item = (text: string, ...nested: JSONContent[]): JSONContent => ({
  type: 'listItem',
  content: [paragraph(text), ...nested],
});
const bullets = (...items: JSONContent[]): JSONContent => ({ type: 'bulletList', content: items });
const tasks = (...texts: string[][]): JSONContent => ({
  type: 'taskList',
  content: texts.map(([text, ...nested]) => ({
    type: 'taskItem',
    attrs: { checked: false },
    content: [
      paragraph(text),
      ...(nested.length > 0 ? [bullets(...nested.map((each) => item(each)))] : []),
    ],
  })),
});

/** A note: H1 Plan > text, H2 Beds > text and a list, H2 Water > text; H1 Later > text. */
const NOTE: JSONContent[] = [
  heading(1, 'Plan'),
  paragraph('Intro'),
  heading(2, 'Beds'),
  paragraph('North bed'),
  bullets(item('Tomatoes', bullets(item('Sungold'), item('Stake in May'))), item('Beans')),
  heading(2, 'Water'),
  paragraph('Twice a week'),
  heading(1, 'Later'),
  paragraph('Autumn'),
];

/** A fold state that records what it was told, for checking what reaches the device. */
function recorded(
  initial: Record<string, boolean> = {},
): FoldState & { saved: Record<string, boolean> } {
  const saved = { ...initial };
  return {
    saved,
    isOpen: (key) => saved[key],
    setOpen: (key, open) => {
      saved[key] = open;
    },
  };
}

const posOf = (collab: Collab, text: string, type?: string): number => {
  let found = -1;
  collab.editor.state.doc.descendants((node, pos) => {
    if (found >= 0) return false;
    if (
      (type === undefined || node.type.name === type) &&
      node.isTextblock &&
      node.textContent === text
    ) {
      found = pos;
      return false;
    }
    return true;
  });
  if (found < 0) throw new Error(`no "${text}"`);
  return found;
};

/** The heading or item whose first line reads `text`. */
const foldableOf = (collab: Collab, text: string) => {
  const found = foldables(collab.editor.state.doc).find(
    (each) => (each.kind === 'heading' ? each.node : each.node.firstChild)?.textContent === text,
  );
  if (!found) throw new Error(`no foldable "${text}"`);
  return found;
};

const hiddenTexts = (collab: Collab) =>
  [...collab.editor.view.dom.querySelectorAll('.pm-fold-hidden')].map((el) => el.textContent);

const run = (collab: Collab, id: string) =>
  EDITOR_COMMANDS.find((each) => each.id === id)!.run({ editor: collab.editor });

describe('foldables', () => {
  it('finds headings with a section and items with nested content, keyed by text and order', () => {
    const collab = openEditor([
      ...NOTE,
      heading(2, 'Empty'),
      heading(2, 'Water'),
      paragraph('Again'),
    ]);
    const list = foldables(collab.editor.state.doc);
    expect(list.map((each) => each.key)).toEqual([
      '#h|1|Plan|0',
      '#h|2|Beds|0',
      '#li|Tomatoes|0',
      '#h|2|Water|0',
      '#h|1|Later|0',
      '#h|2|Water|1',
    ]);
    // An H1's section runs to the next H1; an H2's to the next H2 or H1.
    const plan = list[0]!;
    expect(plan.to).toBe(posOf(collab, 'Later', 'heading'));
    expect(list[1]!.to).toBe(posOf(collab, 'Water', 'heading'));
    expect(list[2]!.gutter).toBe(true);
    expect(list[2]!.list).toBe('bulletList');
  });

  it('keys nested and task items, and leaves headings inside callouts alone', () => {
    const collab = openEditor([
      tasks(['Buy seeds', 'Beans', 'Peas'], ['Water']),
      bullets(item('Top', bullets(item('Middle', bullets(item('Bottom')))))),
      {
        type: 'callout',
        attrs: { type: 'note', title: '' },
        content: [heading(2, 'Inside'), paragraph('x')],
      },
    ]);
    const list = foldables(collab.editor.state.doc);
    expect(list.map((each) => [each.key, each.gutter, each.list])).toEqual([
      ['#li|Buy seeds|0', true, 'taskList'],
      ['#li|Top|0', true, 'bulletList'],
      ['#li|Middle|0', false, 'bulletList'],
    ]);
  });
});

describe('folding a heading', () => {
  it('hides its section, shows an ellipsis and remembers it on this device only', () => {
    const folds = recorded();
    const collab = openEditor(NOTE, { foldState: folds });
    const markdownBefore = JSON.stringify(collab.editor.getJSON());
    expect(setFolded(collab.editor.view, [foldableOf(collab, 'Beds').pos], true)).toBe(true);
    expect(hiddenTexts(collab)).toEqual(['North bed', 'TomatoesSungoldStake in MayBeans']);
    expect(folds.saved['#h|2|Beds|0']).toBe(false);
    const beds = collab.editor.view.dom.querySelectorAll('h2')[0]!;
    expect(beds.classList.contains('pm-fold-closed')).toBe(true);
    expect(beds.querySelector('.pm-fold-ellipsis')?.getAttribute('aria-label')).toBe(
      'Unfold Heading',
    );
    expect(beds.querySelector('.pm-fold-toggle')?.getAttribute('aria-expanded')).toBe('false');
    // Nothing reaches the note.
    expect(JSON.stringify(collab.editor.getJSON())).toBe(markdownBefore);
  });

  it('folds an H1 over its H2s, and opens again with the chevron', () => {
    const collab = openEditor(NOTE);
    setFolded(collab.editor.view, [foldableOf(collab, 'Plan').pos], true);
    expect(hiddenTexts(collab)).toEqual([
      'Intro',
      'Beds',
      'North bed',
      'TomatoesSungoldStake in MayBeans',
      'Water',
      'Twice a week',
    ]);
    const chevron = collab.editor.view.dom.querySelector<HTMLButtonElement>('h1 .pm-fold-toggle')!;
    expect(chevron.dataset['event']).toBe('editor.fold.toggle');
    chevron.click();
    expect(hiddenTexts(collab)).toEqual([]);
  });

  it('starts folded where this device left it folded', () => {
    const folds = recorded({ '#h|2|Water|0': false, '#li|Tomatoes|0': false });
    const collab = openEditor(NOTE, { foldState: folds });
    expect(hiddenTexts(collab)).toEqual(['Twice a week']);
    const tomatoes = collab.editor.view.dom.querySelector('li.pm-fold-closed');
    expect(tomatoes?.firstElementChild?.textContent).toContain('Tomatoes');
  });

  it('keeps a fold while its heading is renamed, under the new name', () => {
    const folds = recorded();
    const collab = openEditor(NOTE, { foldState: folds });
    setFolded(collab.editor.view, [foldableOf(collab, 'Water').pos], true);
    select(collab.editor.view, posOf(collab, 'Water', 'heading') + 6);
    type(collab.editor.view, 'ing');
    expect(hiddenTexts(collab)).toEqual(['Twice a week']);
    expect(folds.saved['#h|2|Watering|0']).toBe(false);
  });

  it('opens when the caret lands in hidden content (undo, a search, a link)', () => {
    const collab = openEditor(NOTE);
    setFolded(collab.editor.view, [foldableOf(collab, 'Beds').pos], true);
    const north = posOf(collab, 'North bed');
    expect(isFoldHidden(collab.editor.state, north + 2)).toBe(true);
    select(collab.editor.view, north + 2);
    expect(hiddenTexts(collab)).toEqual([]);
    expect(collab.editor.state.selection.from).toBe(north + 2);
  });

  it('opens for a position asked for (a link to a heading in a folded section)', () => {
    const collab = openEditor(NOTE);
    setFolded(collab.editor.view, [foldableOf(collab, 'Plan').pos], true);
    setFolded(collab.editor.view, [foldableOf(collab, 'Beds').pos], true);
    expect(revealPosition(collab.editor.view, posOf(collab, 'North bed') + 1)).toBe(true);
    expect(hiddenTexts(collab)).toEqual([]);
    expect(revealPosition(collab.editor.view, posOf(collab, 'North bed') + 1)).toBe(false);
  });
});

describe('folding a list item', () => {
  it('hides everything after its first line', () => {
    const folds = recorded();
    const collab = openEditor(NOTE, { foldState: folds });
    setFolded(collab.editor.view, [foldableOf(collab, 'Tomatoes').pos], true);
    const li = collab.editor.view.dom.querySelector('li.pm-fold-closed')!;
    expect(li.firstElementChild?.textContent).toContain('Tomatoes');
    expect(li.querySelector('.pm-fold-ellipsis')?.getAttribute('aria-label')).toBe('Unfold Item');
    expect(folds.saved['#li|Tomatoes|0']).toBe(false);
    expect(isFoldHidden(collab.editor.state, posOf(collab, 'Sungold') + 1)).toBe(true);
  });

  it('folds a checklist item with its nested list', () => {
    const collab = openEditor([tasks(['Buy seeds', 'Beans', 'Peas'])]);
    setFolded(collab.editor.view, [foldableOf(collab, 'Buy seeds').pos], true);
    const li = collab.editor.view.dom.querySelector('li.pm-fold-closed')!;
    expect(li.hasAttribute('data-checked')).toBe(true);
    expect(isFoldHidden(collab.editor.state, posOf(collab, 'Peas') + 1)).toBe(true);
  });

  it('Backspace at the start of the next item stops on the folded line instead of joining into it', () => {
    const collab = openEditor(NOTE);
    setFolded(collab.editor.view, [foldableOf(collab, 'Tomatoes').pos], true);
    const before = JSON.stringify(collab.editor.getJSON());
    select(collab.editor.view, posOf(collab, 'Beans') + 1);
    expect(press(collab.editor.view, 'Backspace')).toBe(true);
    expect(JSON.stringify(collab.editor.getJSON())).toBe(before);
    // The caret is at the end of "Tomatoes", still folded.
    const tomatoes = posOf(collab, 'Tomatoes');
    expect(collab.editor.state.selection.from).toBe(tomatoes + 1 + 'Tomatoes'.length);
    expect(foldKey.getState(collab.editor.state)!.folded).toHaveLength(1);
  });

  it('Delete at the end of a folded line deletes nothing hidden', () => {
    const collab = openEditor(NOTE);
    setFolded(collab.editor.view, [foldableOf(collab, 'Water').pos], true);
    const before = JSON.stringify(collab.editor.getJSON());
    const water = posOf(collab, 'Water', 'heading');
    select(collab.editor.view, water + 1 + 'Water'.length);
    expect(press(collab.editor.view, 'Delete')).toBe(true);
    expect(JSON.stringify(collab.editor.getJSON())).toBe(before);
  });
});

describe('fold commands', () => {
  it('Fold folds the innermost heading or item around the caret and keeps the caret in sight', () => {
    const collab = openEditor(NOTE);
    select(collab.editor.view, posOf(collab, 'Sungold') + 3);
    expect(run(collab, 'editor.fold')).toBe(true);
    // The item, not its heading: the caret goes to the end of "Tomatoes".
    expect(foldKey.getState(collab.editor.state)!.folded).toEqual([
      foldableOf(collab, 'Tomatoes').pos,
    ]);
    expect(isFoldHidden(collab.editor.state, collab.editor.state.selection.from)).toBe(false);
    // Again: the heading around it.
    expect(run(collab, 'editor.fold')).toBe(true);
    expect(foldKey.getState(collab.editor.state)!.folded).toContain(foldableOf(collab, 'Beds').pos);
    expect(collab.editor.state.selection.from).toBe(posOf(collab, 'Beds', 'heading') + 5);
    expect(run(collab, 'editor.unfold')).toBe(true);
    expect(foldKey.getState(collab.editor.state)!.folded).not.toContain(
      foldableOf(collab, 'Beds').pos,
    );
  });

  it('Fold All and Unfold All', () => {
    const folds = recorded();
    const collab = openEditor(NOTE, { foldState: folds });
    select(collab.editor.view, posOf(collab, 'Twice a week') + 2);
    expect(run(collab, 'editor.foldAll')).toBe(true);
    expect(foldKey.getState(collab.editor.state)!.folded).toHaveLength(5);
    expect(collab.editor.state.selection.from).toBe(posOf(collab, 'Plan', 'heading') + 5);
    // Plan's six blocks and Later's one.
    expect(hiddenTexts(collab)).toHaveLength(7);
    expect(run(collab, 'editor.unfoldAll')).toBe(true);
    expect(hiddenTexts(collab)).toEqual([]);
    expect(Object.values(folds.saved).every((open) => open)).toBe(true);
  });

  it('declines where nothing folds, so the keys keep their usual meaning', () => {
    const collab = openEditor([paragraph('Just text')]);
    expect(foldAtSelection(collab.editor)).toBe(false);
    expect(unfoldAtSelection(collab.editor)).toBe(false);
    expect(setAllFolded(collab.editor, true)).toBe(false);
  });

  it('has keys that do not type on either platform family', () => {
    const fold = EDITOR_COMMANDS.find((each) => each.id === 'editor.fold')!;
    expect(fold.keys).toHaveLength(1);
    expect(fold.keys[0]).toMatch(/^Mod\+(Alt|Shift)\+\[$/);
  });
});

describe('moving blocks past folds', () => {
  const texts = (collab: Collab) => {
    const out: string[] = [];
    collab.editor.state.doc.forEach((node) => out.push(node.textContent));
    return out;
  };

  it('a folded heading moves with its hidden section', () => {
    const collab = openEditor(NOTE);
    setFolded(collab.editor.view, [foldableOf(collab, 'Water').pos], true);
    select(collab.editor.view, posOf(collab, 'Water', 'heading') + 1);
    const view = collab.editor.view;
    expect(moveSelectedBlock(-1)(view.state, view.dispatch, view)).toBe(true);
    expect(texts(collab).slice(2, 6)).toEqual(['Beds', 'North bed', 'Water', 'Twice a week']);
    // Up once more passes the list, then the paragraph: one visible block each time.
    expect(moveSelectedBlock(-1)(view.state, view.dispatch, view)).toBe(true);
    expect(texts(collab).slice(2, 5)).toEqual(['Beds', 'Water', 'Twice a week']);
    expect(foldKey.getState(collab.editor.state)!.folded).toHaveLength(1);
  });

  it('a block moving down hops over a folded section, joins it, and the fold opens to show it', () => {
    const collab = openEditor([
      paragraph('Lead'),
      heading(2, 'Folded'),
      paragraph('a'),
      paragraph('b'),
      heading(2, 'Tail'),
    ]);
    setFolded(collab.editor.view, [foldableOf(collab, 'Folded').pos], true);
    select(collab.editor.view, 2);
    const view = collab.editor.view;
    expect(moveSelectedBlock(1)(view.state, view.dispatch, view)).toBe(true);
    // (The editor keeps an empty paragraph after a closing heading.)
    expect(texts(collab).slice(0, 5)).toEqual(['Folded', 'a', 'b', 'Lead', 'Tail']);
    // Below "b" it is in Folded's section now, so the fold opens rather than hide the caret.
    expect(foldKey.getState(collab.editor.state)!.folded).toEqual([]);
  });

  it('a block moving up hops over a folded section to above its heading', () => {
    const collab = openEditor([
      heading(2, 'Folded'),
      paragraph('a'),
      paragraph('b'),
      heading(2, 'Next'),
      paragraph('Mover'),
    ]);
    setFolded(collab.editor.view, [foldableOf(collab, 'Folded').pos], true);
    select(collab.editor.view, posOf(collab, 'Next', 'heading') + 1);
    const view = collab.editor.view;
    expect(moveSelectedBlock(-1)(view.state, view.dispatch, view)).toBe(true);
    expect(texts(collab).slice(0, 5)).toEqual(['Next', 'Folded', 'a', 'b', 'Mover']);
    expect(foldKey.getState(collab.editor.state)!.folded).toHaveLength(1);
  });
});

describe('device fold state', () => {
  it('shares the toggles store, so folds and toggles live in one place', () => {
    const state = memoryFoldState();
    const collab = openEditor(NOTE, { foldState: state });
    setFolded(collab.editor.view, [foldableOf(collab, 'Beds').pos], true);
    expect(state.isOpen('#h|2|Beds|0')).toBe(false);
    collab.editor.view.dispatch(
      collab.editor.state.tr.setSelection(TextSelection.create(collab.editor.state.doc, 1)),
    );
    expect(state.isOpen('#h|2|Beds|0')).toBe(false);
  });
});
