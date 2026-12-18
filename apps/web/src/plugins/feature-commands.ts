/** The commands of the app's features that a built-in plugin turns on (PEN-389). */
import type { PluginFeature } from '@penmoss/core/plugin-features';
import type { CommandDefinition } from '../commands/definitions';

/** Which feature a command belongs to, if any. */
export function featureOfCommand(definition: CommandDefinition): PluginFeature | null {
  if (definition.area === 'Symbols') return 'lineSymbols';
  return COMMAND_FEATURES[definition.id] ?? null;
}

const COMMAND_FEATURES: Readonly<Record<string, PluginFeature>> = {
  'note.footnotesPanel': 'footnotesTab',
  'app.homepage': 'homepage',
  'note.setHomepage': 'homepage',
  'workspace.open': 'workspaces',
  'workspace.save': 'workspaces',
};
