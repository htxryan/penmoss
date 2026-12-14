import { NOTE_ROOT } from '@penmoss/model/replica';
import { describe, expect, it, vi } from 'vitest';
import type { KeyMatch, LinkServices } from '../src';
import { codeBlock, openEditor, paragraph } from './support/editor';

const keyLinks = (root: HTMLElement) =>
  [...root.querySelectorAll<HTMLElement>('.pm-key-link')].map((element) => ({
    text: element.textContent,
    key: element.dataset.key,
    noteId: element.dataset.noteId,
    conflict: element.classList.contains('pm-key-link-conflict'),
    title: element.title,
  }));

function fakeServices(map: Map<string, KeyMatch>) {
  const listeners = new Set<() => void>();
  const open = vi.fn();
  const services: LinkServices = {
    title: (id) => [...map.values()].find((m) => m.id === id)?.title ?? null,
    search: () => [],
    resolve: () => null,
    resolveKey: (key) => map.get(key) ?? null,
    hasKeys: () => map.size > 0,
    create: () => null,
    open,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
  return {
    services,
    open,
    notify: () => {
      for (const listener of listeners) listener();
    },
  };
}

describe('bare key auto-links', () => {
  it('decorates resolved keys in prose, skips unknown keys, URLs, and code, without mutating Yjs', () => {
    const map = new Map<string, KeyMatch>([['PEN-12', { id: 'note-12', title: 'Fix sync' }]]);
    const { services } = fakeServices(map);
    const collab = openEditor(
      [
        paragraph('See PEN-12 and PEN-999 and https://example.com/PEN-12.'),
        codeBlock('PEN-12 in code'),
      ],
      { links: services },
    );
    const before = JSON.stringify(collab.replica.doc.get(NOTE_ROOT).toDeltaDeep().toJSON());
    expect(keyLinks(collab.editor.view.dom)).toEqual([
      {
        text: 'PEN-12',
        key: 'PEN-12',
        noteId: 'note-12',
        conflict: false,
        title: 'PEN-12: Fix sync',
      },
    ]);
    expect(JSON.stringify(collab.replica.doc.get(NOTE_ROOT).toDeltaDeep().toJSON())).toBe(before);
    collab.destroy();
  });

  it('refreshes decorations when keys appear or conflict, and opens on plain/modifier clicks', () => {
    const map = new Map<string, KeyMatch>();
    const { services, open, notify } = fakeServices(map);
    const collab = openEditor([paragraph('Blocked by PEN-42')], { links: services });
    expect(keyLinks(collab.editor.view.dom)).toEqual([]);

    map.set('PEN-42', { id: 'note-42', title: 'Auth flow', conflict: true });
    notify();
    expect(keyLinks(collab.editor.view.dom)).toEqual([
      {
        text: 'PEN-42',
        key: 'PEN-42',
        noteId: 'note-42',
        conflict: true,
        title: 'PEN-42 — Multiple notes share this key',
      },
    ]);

    const chip = collab.editor.view.dom.querySelector<HTMLElement>('.pm-key-link')!;
    chip.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, button: 0 }));
    expect(open).toHaveBeenLastCalledWith('note-42', null, 'here');

    chip.dispatchEvent(
      new MouseEvent('click', { bubbles: true, cancelable: true, button: 0, metaKey: true }),
    );
    expect(open).toHaveBeenLastCalledWith('note-42', null, 'tab');

    chip.dispatchEvent(
      new MouseEvent('click', { bubbles: true, cancelable: true, button: 0, altKey: true }),
    );
    expect(open).toHaveBeenLastCalledWith('note-42', null, 'window');
    collab.destroy();
  });
});
