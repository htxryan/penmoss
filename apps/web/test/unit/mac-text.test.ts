// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { PenmossDesktop } from '@penmoss/host-api';
import { CommandCenter, memoryBindings, type ActiveEditor } from '../../src/commands/center';
import { COMMANDS } from '../../src/commands/definitions';
import { blockContextMenu, startContextMenu } from '../../src/desktop/context-menu';
import { startFieldUndo, undoFromMenu } from '../../src/field-undo';
import { isTextField, isWriting, keepComposingKeys } from '../../src/text-field';

// A2049, A2050: ⌘Z is a text field's own, and in the Mac app a right-click offers spelling
// suggestions, Cut, Copy and Paste, with Insert Block still a note's.

const stops: Array<() => void> = [];
afterEach(() => {
  for (const stop of stops.splice(0)) stop();
  document.body.replaceChildren();
  delete window.penmossDesktop;
});

function page() {
  document.body.innerHTML = `
    <textarea id="title"></textarea>
    <input id="find" type="search" />
    <input id="box" type="checkbox" />
    <button id="button">Close</button>
    <div id="cell" contenteditable="true"><b id="in-cell">x</b></div>
    <div id="note" class="ProseMirror" contenteditable="true">
      <p id="text">Beds</p>
      <div contenteditable="false"><input id="caption" type="text" /></div>
    </div>`;
  return (id: string) => document.getElementById(id)!;
}

/** Types into the field with focus as a browser does, and the edits a page asks for. */
function typing() {
  const asked: string[] = [];
  const replaced: Array<[number, number, string]> = [];
  let at = 1000;
  const fire = (field: Element, type: string, inputType: string) => {
    const event = new InputEvent(type, { bubbles: true, cancelable: true, inputType });
    Object.defineProperty(event, 'timeStamp', { value: at });
    return field.dispatchEvent(event);
  };
  const put = (text: string) => {
    const field = document.activeElement as HTMLTextAreaElement;
    replaced.push([field.selectionStart, field.selectionEnd, text]);
    field.setRangeText(text, field.selectionStart, field.selectionEnd, 'end');
    fire(field, 'input', text ? 'insertText' : 'deleteContentBackward');
    return true;
  };
  document.execCommand = (what: string, _ui?: boolean, text = '') => {
    asked.push(what);
    return what === 'insertText' || what === 'delete' ? put(text) : true;
  };
  return {
    asked,
    replaced,
    fire,
    /** Letters 80 ms apart, then a pause. */
    type: (text: string, pause = 2000) => {
      const field = document.activeElement as HTMLTextAreaElement;
      for (const letter of text) {
        fire(field, 'beforeinput', 'insertText');
        put(letter);
        at += 80;
      }
      at += pause;
    },
  };
}

const press = (target: Element, key: string, init: KeyboardEventInit = {}) => {
  const event = new KeyboardEvent('keydown', {
    key,
    code: `Key${key.toUpperCase()}`,
    ctrlKey: true,
    bubbles: true,
    cancelable: true,
    ...init,
  });
  target.dispatchEvent(event);
  return event;
};

describe('text fields (A2049)', () => {
  it('knows a text field from a note’s body, a checkbox and a button', () => {
    const $ = page();
    for (const id of ['title', 'find', 'in-cell', 'caption']) {
      expect(isTextField($(id)), id).toBe(true);
      expect(isWriting($(id)), id).toBe(true);
    }
    for (const id of ['box', 'button']) {
      expect(isTextField($(id)), id).toBe(false);
      expect(isWriting($(id)), id).toBe(false);
    }
    expect(isTextField($('text'))).toBe(false);
    expect(isWriting($('text'))).toBe(true);
    expect(isTextField(null)).toBe(false);
  });

  it('takes back what was typed without a pause as one step, and a step back is one too', () => {
    const $ = page();
    const title = $('title') as HTMLTextAreaElement;
    const { type, asked } = typing();
    stops.push(startFieldUndo(window));
    title.value = 'Beds';
    title.focus();
    title.setSelectionRange(4, 4);
    type(' and paths');
    type(' again');
    const undo = () => expect(press(title, 'z').defaultPrevented).toBe(true);
    const redo = () => expect(press(title, 'z', { shiftKey: true }).defaultPrevented).toBe(true);
    undo();
    expect(title.value).toBe('Beds and paths');
    undo();
    expect(title.value).toBe('Beds');
    undo();
    expect(title.value).toBe('Beds');
    redo();
    expect(title.value).toBe('Beds and paths');
    expect(press(title, 'y').defaultPrevented).toBe(true);
    expect(title.value).toBe('Beds and paths again');
    redo();
    expect(title.value).toBe('Beds and paths again');
    // Typing after an undo starts from there.
    undo();
    type('!');
    undo();
    expect(title.value).toBe('Beds and paths');
    undo();
    expect(title.value).toBe('Beds');
    // Never the browser's own undo, which goes on into the note's text.
    expect(asked).not.toContain('undo');
    expect(asked).not.toContain('redo');
  });

  it('starts a step where the field was left, however quickly it is typed in again', () => {
    const $ = page();
    const title = $('title') as HTMLTextAreaElement;
    const { type, fire } = typing();
    stops.push(startFieldUndo(window));
    title.focus();
    type('Beds', 0);
    title.blur();
    fire(title, 'focusout', '');
    title.focus();
    type(' again');
    press(title, 'z');
    expect(title.value).toBe('Beds');
    press(title, 'z');
    expect(title.value).toBe('');
  });

  it('changes only what differs, and never half an emoji', () => {
    const $ = page();
    const title = $('title') as HTMLTextAreaElement;
    const { type, replaced } = typing();
    stops.push(startFieldUndo(window));
    title.value = 'Beds 🌱 paths';
    title.focus();
    title.setSelectionRange(5, 7);
    type('🌿');
    expect(title.value).toBe('Beds 🌿 paths');
    press(title, 'z');
    expect(title.value).toBe('Beds 🌱 paths');
    expect(replaced.at(-1)).toEqual([5, 7, '🌱']);
  });

  it('starts again when the page changes the field, and leaves other keys alone', () => {
    const $ = page();
    const title = $('title') as HTMLTextAreaElement;
    const { type } = typing();
    stops.push(startFieldUndo(window));
    title.focus();
    type('Beds');
    title.value = 'Paths';
    title.setSelectionRange(5, 5);
    press(title, 'z');
    expect(title.value).toBe('Paths');
    type('!');
    // Not while a word is being composed, nor other keys, nor in the note's text.
    press(title, 'z', { isComposing: true });
    press(title, 'b');
    expect(title.value).toBe('Paths!');
    $('note').focus();
    expect(press($('text'), 'z').defaultPrevented).toBe(false);
  });

  it('answers a browser’s own Edit → Undo, in a field and in the note', () => {
    const $ = page();
    const title = $('title') as HTMLTextAreaElement;
    const { type, fire } = typing();
    stops.push(startFieldUndo(window));
    title.focus();
    type('Beds');
    expect(fire(title, 'beforeinput', 'historyUndo')).toBe(false);
    expect(title.value).toBe('');
    expect(fire(title, 'beforeinput', 'historyRedo')).toBe(false);
    expect(title.value).toBe('Beds');
    // The note's is the editor's command.
    const center = new CommandCenter(COMMANDS, memoryBindings());
    const run = vi.spyOn(center, 'run').mockReturnValue(true);
    center.setEditor({ editor: { view: { dom: $('note') } } } as unknown as ActiveEditor);
    expect(center.undoInNote('undo', $('text'))).toBe(true);
    expect(run).toHaveBeenCalledExactlyOnceWith('editor.undo', { source: 'menu' });
    expect(center.undoInNote('undo', $('caption'))).toBe(false);
    expect(center.undoInNote(null, $('text'))).toBe(false);
    expect(center.undoInNote('undo', $('button'))).toBe(false);
  });

  it('asks the browser for the markdown source’s undo, only while it was typed in last', () => {
    const $ = page();
    const cell = $('cell');
    const { asked, fire } = typing();
    stops.push(startFieldUndo(window));
    cell.focus();
    fire(cell, 'beforeinput', 'insertText');
    cell.append('y');
    fire(cell, 'input', 'insertText');
    press(cell, 'z');
    expect(asked).toEqual(['undo']);
    fire($('note'), 'input', 'insertText');
    press(cell, 'z');
    expect(asked).toEqual(['undo']);
  });

  it('gives Edit → Undo to the field with focus, else to a page with a history of its own', () => {
    const $ = page();
    const { type } = typing();
    stops.push(startFieldUndo(window));
    const find = $('find') as HTMLInputElement;
    find.focus();
    type('beds');
    expect(undoFromMenu('undo')).toBe(true);
    expect(find.value).toBe('');
    expect(undoFromMenu('redo')).toBe(true);
    expect(find.value).toBe('beds');
    // A base takes its keys (cell-history.ts).
    const keys: string[] = [];
    const base = (event: KeyboardEvent) => {
      keys.push(`${event.shiftKey ? 'shift+' : ''}${event.key}`);
      event.preventDefault();
    };
    document.addEventListener('keydown', base);
    stops.push(() => document.removeEventListener('keydown', base));
    $('button').focus();
    expect(undoFromMenu('undo')).toBe(true);
    expect(undoFromMenu('redo')).toBe(true);
    expect(keys).toEqual(['z', 'shift+z']);
    // The note's own undo is the command's.
    $('note').focus();
    expect(undoFromMenu('undo')).toBe(false);
  });

  it('keeps a key an input method has from every handler, in a text field alone', () => {
    const $ = page();
    const heard: string[] = [];
    const listen = (event: KeyboardEvent) => heard.push(event.key);
    document.addEventListener('keydown', listen);
    stops.push(keepComposingKeys(window), () => document.removeEventListener('keydown', listen));
    const composing = { isComposing: true, ctrlKey: false };
    press($('find'), 'Enter', composing);
    press($('title'), 'Escape', composing);
    // Safari's Return, just after the word is chosen.
    press($('find'), 'Enter', { ctrlKey: false, keyCode: 229 });
    expect(heard).toEqual([]);
    press($('find'), 'Enter', { ctrlKey: false });
    // The note's editor follows its own compositions.
    press($('text'), 'Enter', composing);
    expect(heard).toEqual(['Enter', 'Enter']);
  });

  it('never undoes the note from a field inside it', () => {
    const $ = page();
    const center = new CommandCenter(COMMANDS, memoryBindings());
    const undo = vi.fn(() => true);
    center.setEditor({
      editor: { view: { dom: $('note'), hasFocus: () => true }, commands: { undo }, state: {} },
    } as unknown as ActiveEditor);
    const seen = (target: Element) => {
      const event = new KeyboardEvent('keydown', { key: 'z', code: 'KeyZ', ctrlKey: true });
      Object.defineProperty(event, 'target', { value: target });
      return center.handleKeyDown(event);
    };
    expect(seen($('caption'))).toBe(false);
    expect(undo).not.toHaveBeenCalled();
  });
});

describe('the right-click menu for text (A2050)', () => {
  function mac() {
    let ask: (clicked: { misspelled: boolean }) => void = () => undefined;
    const show = vi.fn();
    const bridge = {
      contextMenu: {
        onAsked: (listener: typeof ask) => {
          ask = listener;
          return () => undefined;
        },
        show,
      },
    } as unknown as PenmossDesktop;
    window.penmossDesktop = bridge;
    stops.push(startContextMenu(bridge));
    return { show, ask: (misspelled: boolean) => ask({ misspelled }) };
  }

  it('opens Insert Block at once in a browser, which has a menu of its own', () => {
    expect(blockContextMenu()).toBe(true);
  });

  it('opens Insert Block when the word is spelled right, else the suggestions', () => {
    const { show, ask } = mac();
    const defer = blockContextMenu() as (open: () => boolean) => void;
    const open = vi.fn(() => true);
    defer(open);
    ask(false);
    expect(open).toHaveBeenCalledOnce();
    expect(show).not.toHaveBeenCalled();
    defer(open);
    ask(true);
    expect(open).toHaveBeenCalledOnce();
    expect(show).toHaveBeenCalledOnce();
    // A field, a link, selected text: main's menu, as nothing waits.
    ask(false);
    expect(show).toHaveBeenCalledTimes(2);
  });

  it('forgets a note’s right-click that was never answered', () => {
    const { show, ask } = mac();
    const defer = blockContextMenu() as (open: () => boolean) => void;
    const open = vi.fn(() => true);
    defer(open);
    window.dispatchEvent(new MouseEvent('contextmenu'));
    ask(false);
    expect(open).not.toHaveBeenCalled();
    expect(show).toHaveBeenCalledOnce();
  });
});
