/** The commands of the app's features that a built-in plugin turns on (PEN-389). */
import type { PluginFeature } from '@penmoss/core/plugin-features';
import type { CommandDefinition } from '../commands/definitions';

/** Which feature a command belongs to, if any. */
export function featureOfCommand(definition: CommandDefinition): PluginFeature | null {
  if (definition.area === 'Symbols') return 'lineSymbols';
  return COMMAND_FEATURES[definition.id] ?? null;
}

/**
 * Which code block's language a command inserts, if a plugin draws it: Insert: Diagram: Mermaid is
 * there only while a plugin on in the note's notebook draws Mermaid's blocks.
 */
export function codeBlockOfCommand(id: string): string | null {
  return CODE_BLOCK_COMMANDS[id] ?? null;
}

const CODE_BLOCK_COMMANDS: Readonly<Record<string, string>> = {
  'editor.insert.mermaid': 'mermaid',
};

const COMMAND_FEATURES: Readonly<Record<string, PluginFeature>> = {
  // Insert: Symbol, the block menu's symbol picker for the line.
  'editor.insert.symbol': 'lineSymbols',
  'note.footnotesPanel': 'footnotesTab',
  'app.homepage': 'homepage',
  'note.setHomepage': 'homepage',
  'workspace.open': 'workspaces',
  'workspace.save': 'workspaces',
};
