// @vitest-environment happy-dom
import type { PropertyOption } from '@penmoss/core/properties';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { EditOptionsDialog } from '../../src/properties/EditOptions';
import { optionsEdit, type OptionsEdit } from '../../src/properties/options';

const BEFORE: PropertyOption[] = [
  { value: 'To Read', colour: 'slate' },
  { value: 'Reading', colour: 'blue' },
  { value: 'Finished', colour: 'moss' },
];

describe('optionsEdit (PEN-267)', () => {
  it('keeps the order, works out renames and deletes, and drops blank rows', () => {
    const edit = optionsEdit(BEFORE, [
      { value: 'Reading', original: 'Reading', colour: 'teal' },
      { value: 'Want to Read', original: 'To Read', colour: 'slate' },
      { value: '  ', original: null, colour: 'red' },
      { value: 'Abandoned', original: null, colour: 'rose' },
    ]);
    expect(edit.options).toEqual([
      { value: 'Reading', colour: 'teal' },
      { value: 'Want to Read', colour: 'slate' },
      { value: 'Abandoned', colour: 'rose' },
    ]);
    expect(edit.renames).toEqual({ 'To Read': 'Want to Read' });
    expect([...edit.deleted]).toEqual(['Finished']);
  });

  it('takes an option emptied of its text as deleted', () => {
    const edit = optionsEdit(BEFORE, [
      { value: '', original: 'To Read', colour: 'slate' },
      { value: 'Reading', original: 'Reading', colour: 'blue' },
      { value: 'Finished', original: 'Finished', colour: 'moss' },
    ]);
    expect(edit.renames).toEqual({});
    expect([...edit.deleted]).toEqual(['To Read']);
  });
});

let root: Root | null = null;
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  document.body.replaceChildren();
});

function click(element: Element | null) {
  act(() => {
    element?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
  });
}

function type(field: HTMLInputElement, text: string) {
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(field, text);
    field.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

describe('Edit Options… (PEN-267)', () => {
  function show(onSave: (edit: OptionsEdit) => void) {
    const host = document.createElement('div');
    document.body.append(host);
    root = createRoot(host);
    act(() =>
      root!.render(
        <EditOptionsDialog
          name="Status"
          notebook="Personal"
          options={BEFORE}
          uses={{ 'To Read': 3, Reading: 1 }}
          onSave={onSave}
          onCancel={() => undefined}
        />,
      ),
    );
    return document.body;
  }
  const rows = (host: HTMLElement) => [
    ...host.querySelectorAll<HTMLElement>('[data-testid="edit-option"]'),
  ];
  const submit = (host: HTMLElement) => {
    act(() => {
      host
        .querySelector('[data-testid="edit-options"] form')!
        .dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    });
  };

  it('names the notebook, and counts each option’s notes', () => {
    const host = show(() => undefined);
    expect(host.textContent).toContain('Every note in Personal with a Status uses these options');
    expect(rows(host).map((row) => row.querySelector('.opt-uses')!.textContent)).toEqual([
      '3 notes',
      '1 note',
      '0 notes',
    ]);
  });

  it('renames, reorders, recolours, adds and deletes (asked first), and saves it all', () => {
    const onSave = vi.fn();
    const host = show(onSave);
    type(rows(host)[0]!.querySelector('[data-testid="edit-option-name"]')!, 'Want to Read');
    click(rows(host)[1]!.querySelector('[aria-label="Move Reading Up"]'));
    click(rows(host)[0]!.querySelector('.opt-swatch'));
    click(host.querySelector('.opt-palette [aria-label="Teal"]'));
    // Deleting asks, naming the notes that lose it.
    click(rows(host)[1]!.querySelector('[data-testid="edit-option-delete"]'));
    expect(host.querySelector('[data-testid="edit-option-ask"]')!.textContent).toContain(
      '3 notes lose this Status when you save',
    );
    click(host.querySelector('[data-testid="edit-option-delete-confirm"]'));
    type(host.querySelector('[data-testid="edit-option-new"]')!, 'Abandoned');
    click(host.querySelector('[data-testid="edit-option-add"]'));
    submit(host);
    const edit = onSave.mock.calls[0]![0] as OptionsEdit;
    expect(edit.options.map((o) => o.value)).toEqual(['Reading', 'Finished', 'Abandoned']);
    expect(edit.options[0]!.colour).toBe('teal');
    // Renamed, then deleted: only the delete is left.
    expect(edit.renames).toEqual({});
    expect([...edit.deleted]).toEqual(['To Read']);
  });

  it('won’t save two options alike', () => {
    const onSave = vi.fn();
    const host = show(onSave);
    type(rows(host)[1]!.querySelector('[data-testid="edit-option-name"]')!, 'to read');
    expect(host.querySelector('[role="alert"]')!.textContent).toBe(
      'There are two options called “to read”.',
    );
    submit(host);
    expect(onSave).not.toHaveBeenCalled();
  });
});
