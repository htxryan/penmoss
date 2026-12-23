// @vitest-environment happy-dom
import { initNote } from '@penmoss/model/note';
import { readProperties, setProperty } from '@penmoss/model/properties';
import {
  addPropertyOptions,
  readPropertySchema,
  setPropertySchemaEntry,
} from '@penmoss/model/workspace';
import { createYjs14Replica, type Yjs14Replica } from '@penmoss/model/yjs14';
import { act, useSyncExternalStore } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// The notebook's WorkspaceDoc, where its property schema lives (PEN-267), and its notes service.
const fake = vi.hoisted(() => ({
  workspace: null as unknown as Yjs14Replica,
  changeOptions: null as unknown as (...args: unknown[]) => Promise<string[]>,
}));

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
      propertyTypes: { rating: 'number', author: 'text', status: 'text' },
      properties: { rating: 4, author: 'Ursula K. Le Guin', status: 'Reading' },
    },
  ],
  useNotes: () => ({ changeOptions: (...args: unknown[]) => fake.changeOptions(...args) }),
}));
vi.mock('../../src/sources/hooks', () => ({ useSource: () => ({ name: 'Personal' }) }));
vi.mock('../../src/workspace/hooks', () => ({
  useWorkspace: () => ({
    setPropertySchemaEntry: (name: string, entry: never) =>
      setPropertySchemaEntry(fake.workspace.doc, name, entry),
    addPropertyOptions: (name: string, values: readonly string[]) =>
      addPropertyOptions(fake.workspace.doc, name, values),
  }),
  useWorkspaceState: () => {
    useSyncExternalStore(
      (listener) => fake.workspace.onUpdate(listener),
      () => fake.workspace.doc.clientID + JSON.stringify(readPropertySchema(fake.workspace.doc)),
    );
    return { snapshot: { propertySchema: readPropertySchema(fake.workspace.doc) } };
  },
}));

const { PropertiesSection } = await import('../../src/properties/PropertiesSection');

let root: Root | null = null;
beforeEach(() => {
  fake.workspace = createYjs14Replica();
  fake.changeOptions = vi.fn(() => Promise.resolve([]));
});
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

  it('saves a number as it is left, and keeps the old one when it is half typed', () => {
    const r = replica();
    setProperty(r.doc, 'rating', 4);
    const host = show(r);
    const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
    const leave = (text: string, badInput: boolean) =>
      act(() => {
        const field = value(host, 'rating');
        Object.defineProperty(field, 'validity', { configurable: true, value: { badInput } });
        field.focus();
        set.call(field, text);
        field.dispatchEvent(new Event('input', { bubbles: true }));
        field.blur();
      });
    leave('3', false);
    expect(readProperties(r.doc)).toEqual([{ name: 'rating', value: 3 }]);
    // “5e”: the browser says the field is empty, and that it holds something bad.
    leave('', true);
    expect(readProperties(r.doc)).toEqual([{ name: 'rating', value: 3 }]);
    expect(value(host, 'rating').value).toBe('3');
    leave('', false);
    expect(readProperties(r.doc)[0]!.value).toBeNull();
  });

  it('takes a pasted list as its items, and leaves the last in the field', () => {
    const r = replica();
    setProperty(r.doc, 'shelves', ['fiction']);
    const host = show(r);
    const field = row(host, 'shelves').querySelector<HTMLInputElement>(
      '[data-testid="property-list-add"]',
    )!;
    const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
    act(() => {
      set.call(field, 'trees, fiction, , long reads');
      field.dispatchEvent(new Event('input', { bubbles: true }));
    });
    expect(readProperties(r.doc)[0]!.value).toEqual(['fiction', 'trees']);
    expect(field.value).toBe('long reads');
    act(() => {
      field.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    });
    expect(readProperties(r.doc)[0]!.value).toEqual(['fiction', 'trees', 'long reads']);
  });

  it('suggests the names other notes use that this one lacks', () => {
    const r = replica();
    setProperty(r.doc, 'author', 'Richard Powers');
    const host = show(r);
    act(() => host.querySelector<HTMLButtonElement>('[data-testid="property-add"]')!.click());
    const options = [...host.querySelectorAll('datalist option')].map((o) =>
      o.getAttribute('value'),
    );
    // Aliases is always offered, as a list (PEN-365).
    expect(options).toEqual(['rating', 'status', 'aliases']);
  });
});

function click(element: Element | null) {
  act(() => {
    element?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
  });
}

describe('Select and Multi-select (PEN-267)', () => {
  it('shows a Select as its option chip and picks another option, or creates one', () => {
    setPropertySchemaEntry(fake.workspace.doc, 'status', {
      type: 'select',
      options: [
        { value: 'To Read', colour: 'slate' },
        { value: 'Reading', colour: 'blue' },
      ],
    });
    const r = replica();
    setProperty(r.doc, 'status', 'To Read');
    const host = show(r);
    const button = row(host, 'status').querySelector('[data-testid="option-picker"]')!;
    expect(button.querySelector('.opt-chip')!.textContent).toBe('To Read');
    click(button);
    const options = [...document.querySelectorAll<HTMLElement>('[data-testid="option"]')];
    expect(options.map((each) => each.dataset['option'])).toEqual(['To Read', 'Reading']);
    expect(options[0]!.getAttribute('aria-checked')).toBe('true');
    click(options[1]!);
    expect(readProperties(r.doc)).toEqual([{ name: 'status', value: 'Reading' }]);
    // A new one, typed in the field, becomes an option and the value.
    click(row(host, 'status').querySelector('[data-testid="option-picker"]'));
    const find = document.querySelector<HTMLInputElement>('[data-testid="option-find"]')!;
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(
        find,
        'Finished',
      );
      find.dispatchEvent(new Event('input', { bubbles: true }));
    });
    click(document.querySelector('[data-testid="option-create"]'));
    expect(readProperties(r.doc)).toEqual([{ name: 'status', value: 'Finished' }]);
    expect(readPropertySchema(fake.workspace.doc)['status']!.options!.map((o) => o.value)).toEqual([
      'To Read',
      'Reading',
      'Finished',
    ]);
  });

  it('adds and takes out a Multi-select’s options, and Clear empties it', () => {
    setPropertySchemaEntry(fake.workspace.doc, 'genres', {
      type: 'multiselect',
      options: [
        { value: 'Fiction', colour: 'moss' },
        { value: 'Climate', colour: 'teal' },
      ],
    });
    const r = replica();
    setProperty(r.doc, 'genres', ['Fiction']);
    const host = show(r);
    click(row(host, 'genres').querySelector('[data-testid="option-picker"]'));
    click(document.querySelector('[data-testid="option"][data-option="Climate"]'));
    expect(readProperties(r.doc)).toEqual([{ name: 'genres', value: ['Fiction', 'Climate'] }]);
    // It stays open: take Fiction out.
    click(document.querySelector('[data-testid="option"][data-option="Fiction"]'));
    expect(readProperties(r.doc)).toEqual([{ name: 'genres', value: ['Climate'] }]);
    click(document.querySelector('[data-testid="option-clear"]'));
    expect(readProperties(r.doc)).toEqual([{ name: 'genres', value: [] }]);
  });

  it('retyping Text to Select makes the notebook’s values its options', () => {
    const r = replica();
    setProperty(r.doc, 'status', 'To Read');
    const host = show(r);
    click(row(host, 'status').querySelector('[data-testid="property-name"]'));
    click(host.querySelector('[data-testid="property-type-select"]'));
    const entry = readPropertySchema(fake.workspace.doc)['status']!;
    expect(entry.type).toBe('select');
    expect(entry.options!.map((o) => o.value)).toEqual(['Reading', 'To Read']);
    expect(row(host, 'status').querySelector('.opt-chip')!.textContent).toBe('To Read');
    // And back to Text leaves the schema.
    click(row(host, 'status').querySelector('[data-testid="property-name"]'));
    click(host.querySelector('[data-testid="property-type-text"]'));
    expect(readPropertySchema(fake.workspace.doc)['status']).toBeUndefined();
  });
});
