// @vitest-environment happy-dom
/**
 * Quick Capture's web clip boxes (PEN-213): shown for a link, starting from the settings, the
 * destination resting while one is ticked, and a page that can't be saved keeping the capture
 * with why, Save Link Only and Try Again.
 */
import type { ClipHost } from '@penmoss/core/clip';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CaptureForm } from '../../src/capture/CaptureForm';
import { NotesProvider } from '../../src/notes/context';
import type { Notes } from '../../src/notes/service';
import { SourcesContext } from '../../src/sources/hooks';
import type { Sources, SourcesState } from '../../src/sources/registry';
import { WorkspaceContext } from '../../src/workspace/hooks';
import type { Workspace } from '../../src/workspace/service';

const saved = vi.hoisted(() => [] as { text: string; destination: string }[]);
vi.mock('../../src/capture/save', () => ({
  saveCapture: (_notes: unknown, _workspace: unknown, text: string, destination: string) => {
    saved.push({ text, destination });
    return Promise.resolve({ noteId: 'n1', destination });
  },
}));

let settings: Record<string, unknown> = {};
const workspace = { settings: () => settings } as unknown as Workspace;
const journal = { id: 'git-journal', name: 'Journal', kind: 'git', notes: {}, workspace };
const state = {
  all: [journal],
  journal,
  root: journal,
  journalPicked: true,
  loaded: true,
} as unknown as SourcesState;
const sources = { subscribe: () => () => undefined, getState: () => state } as unknown as Sources;

const notFound = () => Promise.resolve({ ok: false, reason: 'status', status: 404 } as const);
const unreachable = () => Promise.resolve({ ok: false, reason: 'network' } as const);
const refusing: ClipHost = { page: notFound, picture: unreachable, render: notFound };

let root: Root | null = null;
const box = document.createElement('div');
document.body.append(box);
const $ = <T extends Element = HTMLElement>(id: string) =>
  box.querySelector<T>(`[data-testid="${id}"]`);

function render(host: ClipHost | null) {
  act(() =>
    root!.render(
      <SourcesContext.Provider value={sources}>
        <NotesProvider notes={{} as Notes}>
          <WorkspaceContext.Provider value={workspace}>
            <CaptureForm onSaved={() => undefined} onCancel={() => undefined} clipHost={host} />
          </WorkspaceContext.Provider>
        </NotesProvider>
      </SourcesContext.Provider>,
    ),
  );
}

function type(text: string) {
  const field = $<HTMLTextAreaElement>('capture-text')!;
  act(() => {
    // React skips an input whose value its tracker already holds: tell it the old one.
    field.value = text;
    (
      field as unknown as { _valueTracker?: { setValue(value: string): void } }
    )._valueTracker?.setValue('');
    field.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

/** Waits (inside act) until `done`, as the clip's code loads lazily. */
async function until(done: () => boolean) {
  for (let i = 0; i < 200 && !done(); i++) {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 25));
    });
  }
}

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  settings = {};
  saved.length = 0;
  root = createRoot(box);
});

afterEach(() => {
  act(() => root?.unmount());
  root = null;
});

describe('Quick Capture’s clip boxes (PEN-213)', () => {
  it('shows them only for a link, and only where a host can fetch', () => {
    render(refusing);
    type('buy milk');
    expect($('capture-clip')).toBeNull();
    type('read https://example.com/a later');
    expect($('capture-clip')).not.toBeNull();
    expect($<HTMLInputElement>('capture-page-text')!.checked).toBe(true);
    expect($<HTMLInputElement>('capture-screenshot')!.checked).toBe(false);
    expect($<HTMLFieldSetElement>('capture-dest')!.disabled).toBe(true);
    expect(box.querySelector<HTMLInputElement>('input[value="inbox"]')!.checked).toBe(true);
    expect($('capture-clip-hint')!.textContent).toBe('Pages always go in a new note in Inbox.');
    render(null);
    expect($('capture-clip')).toBeNull();
    expect($<HTMLFieldSetElement>('capture-dest')!.disabled).toBe(false);
  });

  it('starts from the settings, hides Save Screenshot without a web view, and rests nothing when both are off', () => {
    settings = { 'capture.pageText': false, 'capture.screenshot': true };
    render({ page: notFound, picture: unreachable });
    type('https://example.com/a');
    expect($<HTMLInputElement>('capture-page-text')!.checked).toBe(false);
    expect($('capture-screenshot')).toBeNull();
    expect($<HTMLFieldSetElement>('capture-dest')!.disabled).toBe(false);
    expect($('capture-clip-hint')).toBeNull();
  });

  it('keeps the capture when the page can’t be saved, then saves the link alone', async () => {
    render(refusing);
    type('https://example.com/a');
    act(() => $('capture-save')!.click());
    await until(() => box.querySelector('[role="alert"]') !== null);
    expect(box.querySelector('[role="alert"]')!.textContent).toBe(
      'Couldn’t save the page: the site answered 404.',
    );
    expect($('capture-save')).toBeNull();
    expect($('capture-try-again')!.textContent).toBe('Try Again');
    expect($<HTMLTextAreaElement>('capture-text')!.value).toBe('https://example.com/a');
    // Save Link Only saves where chosen: the destination is back, the hint gone.
    expect($<HTMLFieldSetElement>('capture-dest')!.disabled).toBe(false);
    expect(box.querySelector<HTMLInputElement>('input[value="daily"]')!.checked).toBe(true);
    expect($('capture-clip-hint')).toBeNull();
    act(() => $('capture-link-only')!.click());
    await until(() => saved.length > 0);
    expect(saved).toEqual([{ text: 'https://example.com/a', destination: 'daily' }]);
  });
});
