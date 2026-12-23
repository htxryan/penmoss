import { plainDate } from '@penmoss/core/periodic';
import { describe, expect, it, vi } from 'vitest';
import { availableBlockItems, closeDuePicker, duePickerOpen, EDITOR_COMMANDS } from '../src';
import { openEditor } from './support/editor';

const WED = plainDate(2026, 12, 23);
const p = (...text: unknown[]) => ({
  type: 'paragraph',
  content: text.map((each) => (typeof each === 'string' ? { type: 'text', text: each } : each)),
});
const task = (text: unknown, checked = false, ...rest: unknown[]) => ({
  type: 'taskItem',
  attrs: { checked },
  content: [p(...(Array.isArray(text) ? (text as unknown[]) : [text])), ...rest],
});
const tasks = (...items: unknown[]) => ({ type: 'taskList', content: items });

function open(content: unknown[]) {
  const { editor } = openEditor(content as never, { today: () => WED });
  const caretIn = (text: string) => {
    let at = -1;
    editor.state.doc.descendants((node, pos) => {
      if (at < 0 && node.isText && node.text!.includes(text)) at = pos + node.text!.indexOf(text);
    });
    editor.commands.setTextSelection(at);
  };
  const chips = () =>
    [...editor.view.dom.querySelectorAll<HTMLElement>('.pm-due')].map((chip) => [
      chip.textContent,
      chip.dataset['due'],
    ]);
  const run = () =>
    EDITOR_COMMANDS.find(({ id }) => id === 'editor.dueDate')!.run({ editor, source: 'palette' });
  const menu = () => document.querySelector<HTMLElement>('[data-testid="due-picker"]');
  const button = (name: string) =>
    [...menu()!.querySelectorAll('button')].find(
      (each) => (each.getAttribute('aria-label') ?? each.firstChild?.textContent) === name,
    )!;
  const press = (key: string, init: KeyboardEventInit = {}) =>
    document.activeElement!.dispatchEvent(
      new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...init }),
    );
  /** Each line's text; not the empty one the editor keeps last. */
  const lines = () =>
    editor.state.doc.textBetween(0, editor.state.doc.content.size, '|').replace(/\|$/, '');
  return { editor, caretIn, chips, run, menu, button, press, lines };
}

describe('due dates in a note (PEN-434)', () => {
  it('shows a task’s date as a chip, late and today marked, and never other text’s', () => {
    const { chips } = open([
      p('Meeting 📅 2026-12-01'),
      tasks(
        task('Renew 📅 2026-12-21'),
        task('Call 📅 2026-12-23'),
        task('Order 📅 2026-12-24'),
        task('Mow 📅 2026-12-01', true),
        task(['Read ', { type: 'text', text: '📅 2026-12-01', marks: [{ type: 'code' }] }]),
        task('Plan', false, p('A note under it 📅 2026-12-01')),
      ),
      p('☐ Post 📅 2026-12-22'),
    ]);
    expect(chips()).toEqual([
      ['📅 2026-12-21', 'late'],
      ['📅 2026-12-23', 'today'],
      ['📅 2026-12-24', undefined],
      ['📅 2026-12-01', undefined],
      ['📅 2026-12-22', 'late'],
    ]);
  });

  it('marks the chip again as the task is ticked and its text typed', () => {
    const { editor, chips } = open([tasks(task('Renew 📅 2026-12-21'))]);
    editor.view.dispatch(editor.state.tr.setNodeMarkup(1, undefined, { checked: true }));
    expect(chips()).toEqual([['📅 2026-12-21', undefined]]);
    editor.view.dispatch(editor.state.tr.setNodeMarkup(1, undefined, { checked: false }));
    expect(chips()).toEqual([['📅 2026-12-21', 'late']]);
    // Its last digit taken away, it is no date.
    const end = 3 + 'Renew 📅 2026-12-21'.length;
    editor.view.dispatch(editor.state.tr.delete(end - 1, end));
    expect(chips()).toEqual([]);
  });

  it('sets, changes and removes the caret’s task’s date, one undo step each', () => {
    const { editor, caretIn, run, menu, button, lines } = open([
      tasks(task('Order seeds'), task('Rest')),
    ]);
    caretIn('Order');
    expect(run()).toBe(true);
    expect(document.activeElement).toBe(button('Today'));
    expect(button('Remove Date')).toBeUndefined();
    button('Tomorrow').click();
    expect(menu()).toBeNull();
    expect(lines()).toBe('Order seeds 📅 2026-12-24|Rest');
    run();
    expect(button('Tomorrow').getAttribute('aria-current')).toBe('true');
    button('Thursday 31 December 2026').click();
    expect(lines()).toBe('Order seeds 📅 2026-12-31|Rest');
    run();
    button('Remove Date').click();
    expect(lines()).toBe('Order seeds|Rest');
    EDITOR_COMMANDS.find(({ id }) => id === 'editor.undo')!.run({ editor });
    expect(lines()).toBe('Order seeds 📅 2026-12-31|Rest');
  });

  it('dates every task in the selection, and none where there is no task', () => {
    const { editor, caretIn, run, menu, button, lines } = open([
      p('Plain'),
      tasks(task('One 📅 2026-12-01'), task('Two')),
    ]);
    caretIn('Plain');
    expect(run()).toBe(false);
    expect(menu()).toBeNull();
    editor.commands.selectAll();
    run();
    button('Next Week').click();
    expect(lines()).toBe('Plain|One 📅 2026-12-28|Two 📅 2026-12-28');
  });

  it('goes through the days and the month with the keyboard, and Escape gives focus back', () => {
    const { editor, caretIn, run, menu, button, press, lines } = open([tasks(task('Order'))]);
    caretIn('Order');
    editor.view.focus();
    run();
    press('ArrowDown');
    press('ArrowDown');
    expect(document.activeElement).toBe(button('Next Week'));
    press('ArrowDown');
    expect(document.activeElement).toBe(button('Wednesday 23 December 2026'));
    press('ArrowDown');
    press('ArrowRight');
    expect(document.activeElement).toBe(button('Thursday 31 December 2026'));
    press('ArrowRight');
    expect(document.activeElement).toBe(button('Friday 1 January 2027'));
    expect(menu()!.textContent).toContain('January 2027');
    press('PageUp');
    expect(document.activeElement).toBe(button('Tuesday 1 December 2026'));
    // Tab goes round inside it.
    press('Tab');
    expect(document.activeElement).toBe(button('Today'));
    press('Tab', { shiftKey: true });
    expect(document.activeElement).toBe(button('Tuesday 1 December 2026'));
    press('Escape');
    expect(menu()).toBeNull();
    expect(editor.view.hasFocus()).toBe(true);
    expect(lines()).toBe('Order');
  });

  it('opens from a press on the chip for that task, wherever the caret is', () => {
    const { editor, button, lines } = open([
      tasks(task('One 📅 2026-12-21'), task('Two 📅 2026-12-22')),
    ]);
    editor.view.dom
      .querySelectorAll('.pm-due')[1]!
      .dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
    expect(duePickerOpen(editor)).toBe(true);
    // The line above is typed in meanwhile: the date is still that task's.
    editor.view.dispatch(editor.state.tr.insertText('First ', 3));
    button('Today').click();
    expect(lines()).toBe('First One 📅 2026-12-21|Two 📅 2026-12-23');
  });

  it('closes for Back and for a press elsewhere, and says so', () => {
    const { editor, caretIn, run } = open([tasks(task('One'))]);
    caretIn('One');
    const heard = vi.fn();
    editor.on('transaction', heard);
    run();
    expect(heard).toHaveBeenCalled();
    expect(closeDuePicker(editor)).toBe(true);
    expect(closeDuePicker(editor)).toBe(false);
    run();
    document.body.dispatchEvent(new Event('pointerdown', { bubbles: true }));
    expect(duePickerOpen(editor)).toBe(false);
  });

  it('takes a note closed as its menu opens', async () => {
    const { editor, caretIn, run } = open([tasks(task('One 📅 2026-12-24'))]);
    caretIn('One');
    const thrown = vi.fn();
    process.on('unhandledRejection', thrown);
    run();
    editor.destroy();
    await new Promise((done) => setTimeout(done));
    process.off('unhandledRejection', thrown);
    expect(thrown).not.toHaveBeenCalled();
  });

  it('is in the slash menu only in a task', () => {
    const { editor, caretIn } = open([p('Plain'), tasks(task('One'))]);
    const first = () => availableBlockItems(editor)[0]!.id;
    caretIn('Plain');
    expect(first()).toBe('paragraph');
    caretIn('One');
    expect(first()).toBe('dueDate');
  });
});
