import { describe, expect, it } from 'vitest';
import { CommandCenter, memoryBindings, type ActiveEditor } from '../../src/commands/center';
import { COMMANDS } from '../../src/commands/definitions';
import { paneScope } from '../../src/commands/pane-scope';

// PEN-368: each pane's page reaches the commands through a scope that answers only while the pane
// is focused, so ⌘B and the note's commands act on the focused pane's note.

const fakeEditor = (name: string) => ({ name }) as unknown as ActiveEditor;

describe('a pane’s command scope', () => {
  it('registers with the centre only while focused, and hands over as the focus moves', () => {
    const center = new CommandCenter(COMMANDS, memoryBindings());
    const left = paneScope(center, true);
    const right = paneScope(center, false);
    const ran: string[] = [];
    left.commands.register('note.fullWidth', { run: () => void ran.push('left') });
    right.commands.register('note.fullWidth', { run: () => void ran.push('right') });
    center.run('note.fullWidth');
    expect(ran).toEqual(['left']);

    // The focus moves right, in either order of the two panes' effects.
    right.setFocused(true);
    left.setFocused(false);
    center.run('note.fullWidth');
    expect(ran).toEqual(['left', 'right']);

    left.setFocused(true);
    right.setFocused(false);
    center.run('note.fullWidth');
    expect(ran).toEqual(['left', 'right', 'left']);
  });

  it('points the editor commands at the focused pane’s note only', () => {
    const center = new CommandCenter(COMMANDS, memoryBindings());
    const left = paneScope(center, true);
    const right = paneScope(center, false);
    const a = fakeEditor('a');
    const b = fakeEditor('b');
    left.commands.setEditor(a);
    right.commands.setEditor(b);
    expect(center.editor).toBe(a);
    // Each pane sees its own.
    expect(left.commands.editor).toBe(a);
    expect(right.commands.editor).toBe(b);

    // Losing the focus after the other pane took it leaves the other's editor.
    right.setFocused(true);
    left.setFocused(false);
    expect(center.editor).toBe(b);
    // A note closing in the unfocused pane takes nothing from the focused one.
    left.commands.setEditor(null);
    expect(center.editor).toBe(b);
    right.commands.setEditor(null);
    expect(center.editor).toBeNull();
  });

  it('an unregistered handler is gone from the centre and stays gone', () => {
    const center = new CommandCenter(COMMANDS, memoryBindings());
    const pane = paneScope(center, true);
    const off = pane.commands.register('note.fullWidth', { run: () => undefined });
    expect(center.available('note.fullWidth')).toBe(true);
    off();
    expect(center.available('note.fullWidth')).toBe(false);
    pane.setFocused(false);
    pane.setFocused(true);
    expect(center.available('note.fullWidth')).toBe(false);
  });
});
