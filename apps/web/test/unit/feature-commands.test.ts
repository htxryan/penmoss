import { describe, expect, it } from 'vitest';
import { featureOfCommand, featureOfSettingsSection } from '@penmoss/core/plugin-features';

// PEN-389 / PEN-410: each built-in plugin feature owns its commands and settings sections.
describe('featureOfCommand and featureOfSettingsSection', () => {
  it('gives each feature its commands, and the rest none', () => {
    expect(featureOfCommand('app.symbols')).toBe('lineSymbols');
    expect(featureOfCommand('editor.symbol1')).toBe('lineSymbols');
    expect(featureOfCommand('editor.symbolPicker')).toBe('lineSymbols');
    expect(featureOfCommand('editor.insert.symbol')).toBe('lineSymbols');
    expect(featureOfCommand('note.footnotesPanel')).toBe('footnotesTab');
    expect(featureOfCommand('app.homepage')).toBe('homepage');
    expect(featureOfCommand('note.setHomepage')).toBe('homepage');
    expect(featureOfCommand('workspace.open')).toBe('workspaces');
    expect(featureOfCommand('workspace.save')).toBe('workspaces');
    expect(featureOfCommand('note.new')).toBeNull();
    expect(featureOfCommand('note.backlinksPanel')).toBeNull();
  });

  it('gives each feature its settings sections, and the rest none', () => {
    expect(featureOfSettingsSection('symbols')).toBe('lineSymbols');
    expect(featureOfSettingsSection('appearance')).toBeNull();
  });
});
