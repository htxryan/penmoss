// @vitest-environment happy-dom
import { initNote } from '@penmoss/model/note';
import { readProperties, setProperty } from '@penmoss/model/properties';
import { createYjs14Replica, type Yjs14Replica } from '@penmoss/model/yjs14';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';

// Other notes in the notebook, as the note list gives them: their properties' names and types.
vi.mock('../../src/notes/hooks', () => ({
  useNoteList: () => [
    {
      id: 'b',
      title: 'B',
      excerpt: '',
      updatedAt: 1,
      unsynced: false,
      tags: [],
      propertyTypes: { rating: 'number', author: 'text' },
    },
  ],
}));

const { PropertiesSection } = await import('../../src/notes/PropertiesSection');

let root: Root | null = null;
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  document.body.replaceChildren();
});

function replica(): Yjs14Replica {
  const r = createYjs14Replica();
  initNote(r.doc, { id: '01NOTE', created: '2026-12-02T09:00:00Z', kind: 'note' }, 'Overstory');
  return r;
}

function show(r: Yjs14Replica): HTMLElement {
  const host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  act(() => root!.render(<PropertiesSection replica={r} />));
  return host;
}

const row = (host: HTMLElement, name: string) =>
  host.querySelector<HTMLElement>(`[data-testid="property"][data-property="${name}"]`)!;
const value = (host: HTMLElement, name: string) =>
  row(host, name).querySelector<HTMLInputElement>('[data-testid="property-value"]')!;

describe('the Properties section (PEN-208)', () => {
  it('shows only Add Property… when the note has none', () => {
    const host = show(replica());
    expect(host.querySelector('[data-testid="properties"]')).toBeNull();
    expect(host.querySelector('[data-testid="property-add"]')!.textContent).toBe('Add Property…');
  });

  it('gives each property the control for its type, in order, and Other read-only', () => {
    const r = replica();
    setProperty(r.doc, 'author', 'Richard Powers');
    setProperty(r.doc, 'rating', 4.5);
    setProperty(r.doc, 'finished', true);
    setProperty(r.doc, 'started', '2026-11-30');
    setProperty(r.doc, 'due', '2026-12-24T09:30');
    setProperty(r.doc, 'shelves', ['fiction', 'trees']);
    setProperty(r.doc, 'shop', { name: 'Daunt' });
    const host = show(r);
    const names = [...host.querySelectorAll<HTMLElement>('[data-testid="property"]')].map(
      (each) => each.dataset['property'],
    );
    expect(names).toEqual(['author', 'rating', 'finished', 'started', 'due', 'shelves', 'shop']);
    expect(value(host, 'author').type).toBe('text');
    expect(value(host, 'rating').type).toBe('number');
    expect(value(host, 'finished').type).toBe('checkbox');
    expect(value(host, 'finished').checked).toBe(true);
    expect(value(host, 'started').type).toBe('date');
    expect(value(host, 'due').type).toBe('datetime-local');
    expect(
      [...row(host, 'shelves').querySelectorAll('.tag-chip-name')].map((chip) => chip.textContent),
    ).toEqual(['fiction', 'trees']);
    expect(value(host, 'shop').tagName).toBe('CODE');
    expect(value(host, 'shop').textContent).toBe('{"name":"Daunt"}');
  });

  it('follows the note as it changes elsewhere, and saves a checkbox as true or false', () => {
    const r = replica();
    setProperty(r.doc, 'finished', false);
    const host = show(r);
    act(() => value(host, 'finished').click());
    expect(readProperties(r.doc)).toEqual([{ name: 'finished', value: true }]);
    act(() => void setProperty(r.doc, 'rating', null, null, 'number'));
    // An empty Number is still a Number field.
    expect(value(host, 'rating').type).toBe('number');
  });

  it('suggests the names other notes use that this one lacks', () => {
    const r = replica();
    setProperty(r.doc, 'author', 'Richard Powers');
    const host = show(r);
    act(() => host.querySelector<HTMLButtonElement>('[data-testid="property-add"]')!.click());
    const options = [...host.querySelectorAll('datalist option')].map((o) =>
      o.getAttribute('value'),
    );
    expect(options).toEqual(['rating']);
  });
});
