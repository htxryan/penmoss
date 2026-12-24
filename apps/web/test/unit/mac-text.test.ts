// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { PenmossDesktop } from '@penmoss/host-api';
import { CommandCenter, memoryBindings, type ActiveEditor } from '../../src/commands/center';
import { COMMANDS } from '../../src/commands/definitions';
import { blockContextMenu, startContextMenu } from '../../src/desktop/context-menu';
import { startFieldUndo, undoFromMenu } from '../../src/desktop/field-undo';
import { isTextField, isWriting } from '../../src/text-field';

// A2049, A2050: text in the Mac app. ⌘Z is a text field's own, and a right-click offers spelling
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

/** Records what the page asks a field to undo (happy-dom has no undo history). */
function undos(): string[] {
  const asked: string[] = [];
  document.execCommand = (what: string) => {
    asked.push(what);
    return true;
  };
  return asked;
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

  it('undoes and redoes typing in the field with focus, and leaves the note’s keys alone', () => {
    const $ = page();
    const asked = undos();
    stops.push(startFieldUndo(window));
    $('title').focus();
    expect(press($('title'), 'z').defaultPrevented).toBe(true);
    expect(press($('title'), 'z', { shiftKey: true }).defaultPrevented).toBe(true);
    expect(press($('title'), 'y').defaultPrevented).toBe(true);
    expect(asked).toEqual(['undo', 'redo', 'redo']);
    // Not while a word is being composed, nor other keys, nor in the note's text.
    press($('title'), 'z', { isComposing: true });
    press($('title'), 'b');
    $('note').focus();
    expect(press($('text'), 'z').defaultPrevented).toBe(false);
    expect(asked).toHaveLength(3);
  });

  it('gives Edit → Undo to the field with focus, else to a page with a history of its own', () => {
    const $ = page();
    const asked = undos();
    $('find').focus();
    expect(undoFromMenu('redo')).toBe(true);
    expect(asked).toEqual(['redo']);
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
    expect(asked).toHaveLength(1);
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
