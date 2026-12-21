import { describe, expect, it } from 'vitest';
import {
  APP_COMMAND_SPECS,
  COMMAND_SPECS,
  EDITOR_COMMAND_SPECS,
  resolveCommandKeys,
} from '../src/ui-data/commands';

describe('shared command specs (@penmoss/core/commands)', () => {
  it('has unique ids across app and editor commands', () => {
    const ids = COMMAND_SPECS.map((spec) => spec.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(COMMAND_SPECS.length).toBe(APP_COMMAND_SPECS.length + EDITOR_COMMAND_SPECS.length);
  });

  it('includes insert commands for core blocks and callouts', () => {
    const ids = new Set(EDITOR_COMMAND_SPECS.map((spec) => spec.id));
    expect(ids.has('editor.insert.paragraph')).toBe(true);
    expect(ids.has('editor.insert.callout')).toBe(true);
    expect(ids.has('editor.insert.callout-note')).toBe(true);
    expect(ids.has('editor.insert.callout-quote')).toBe(true);
    expect(ids.has('editor.insert.toggle')).toBe(true);
  });

  it('resolves Apple and non-Apple default shortcuts', () => {
    const newNote = APP_COMMAND_SPECS.find((spec) => spec.id === 'note.new')!;
    expect(resolveCommandKeys(newNote.keys, true)).toEqual(['Mod+Alt+N']);
    expect(resolveCommandKeys(newNote.keys, false)).toEqual(['Alt+N']);
    const bold = EDITOR_COMMAND_SPECS.find((spec) => spec.id === 'editor.bold')!;
    expect(resolveCommandKeys(bold.keys, true)).toEqual(['Mod+B']);
    expect(resolveCommandKeys(bold.keys, false)).toEqual(['Mod+B']);
  });
});
