import { describe, expect, it } from 'vitest';
import { COMMANDS } from '../../src/commands/definitions';
import { codeBlockOfCommand, featureOfCommand } from '../../src/plugins/host/feature-commands';

// PEN-389: the commands each built-in plugin's feature brings.
describe('featureOfCommand', () => {
  it('gives each feature its commands, and the rest none', () => {
    const of = (id: string) => featureOfCommand(COMMANDS.find((each) => each.id === id)!);
    expect(of('app.symbols')).toBe('lineSymbols');
    expect(of('editor.symbol1')).toBe('lineSymbols');
    expect(of('editor.symbolPicker')).toBe('lineSymbols');
    expect(of('editor.insert.symbol')).toBe('lineSymbols');
    expect(of('note.footnotesPanel')).toBe('footnotesTab');
    expect(of('app.homepage')).toBe('homepage');
    expect(of('note.setHomepage')).toBe('homepage');
    expect(of('workspace.open')).toBe('workspaces');
    expect(of('workspace.save')).toBe('workspaces');
    expect(of('note.new')).toBeNull();
    expect(of('note.backlinksPanel')).toBeNull();
  });

  it('names the code block an insert command adds, while a plugin draws it', () => {
    expect(codeBlockOfCommand('editor.insert.mermaid')).toBe('mermaid');
    expect(codeBlockOfCommand('editor.insert.table')).toBeNull();
  });
});
