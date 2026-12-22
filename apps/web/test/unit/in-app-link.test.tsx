// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { handleNoteBodyClick } from '../../src/notes/in-app-link';
import { setHistoryDriver, type HistoryDriver } from '../../src/router';
import type { GitSource } from '../../src/sources';

// A click on a link to a Penmoss note, handled through React as NoteView does: the page opens
// where the click asked (PEN-140, PEN-351), and never in the browser too.

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const NOTE = '01JB7Q3V6M8K2T9RZ4XN5C1HPA';
const RELAY = 'https://notes.example.com';
const source = {
  workspace: { settings: () => ({}) },
  notes: { knows: (id: string) => id === NOTE },
} as unknown as GitSource;

const open = vi.fn();
const navigate = vi.fn();
let root: Root;
let host: HTMLElement;

beforeEach(() => {
  setHistoryDriver({ open, navigate } as unknown as HistoryDriver);
  host = document.body.appendChild(document.createElement('div'));
  root = createRoot(host);
  act(() =>
    root.render(
      <div onClick={(event) => handleNoteBodyClick(event, [source], () => undefined)}>
        <a href={`${RELAY}/app/notes/${NOTE}#Watering`}>the garden plan</a>
      </div>,
    ),
  );
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  setHistoryDriver(null);
  open.mockReset();
  navigate.mockReset();
});

function click(init: MouseEventInit = {}): MouseEvent {
  const event = new MouseEvent('click', { bubbles: true, cancelable: true, ...init });
  act(() => void host.querySelector('a')!.dispatchEvent(event));
  return event;
}

const PATH = `/notes/${NOTE}#Watering`;

describe('a click on a link to a Penmoss note', () => {
  it('opens the note in the tab on screen', () => {
    expect(click().defaultPrevented).toBe(true);
    expect(navigate).toHaveBeenCalledWith(PATH, expect.anything());
    expect(open).not.toHaveBeenCalled();
  });

  it('with ⌘ opens it in a new tab behind, and with ⇧⌘ in front', () => {
    expect(click({ metaKey: true }).defaultPrevented).toBe(true);
    expect(open).toHaveBeenLastCalledWith(PATH, true);
    click({ metaKey: true, shiftKey: true });
    expect(open).toHaveBeenLastCalledWith(PATH, false);
    expect(navigate).not.toHaveBeenCalled();
  });
});
