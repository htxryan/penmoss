/**
 * Plugins' editor actions as commands (Plugin API 2, PEN-364, PEN-361): while a note is being
 * edited, each action of its notebook's plugins that are on is a command, in the palette, the
 * Mac's Format menu and Settings → Keyboard Shortcuts, run on the table, list or selection at
 * the caret. They come and go as plugins are turned on and off.
 */
import { actionApplies } from '@penmoss/editor';
import { comboFromKeymapName } from '@penmoss/editor/keys';
import { actionCommandId, editorContributions } from '@penmoss/plugins';
import { useEffect, useSyncExternalStore } from 'react';
import { useCommands } from '../commands/hooks';
import type { CommandDefinition } from '../commands/definitions';
import { useAllSources } from '../sources/hooks';
import { runEditorAction } from './plugin-services';
import { plugins } from './service';

export function PluginActionCommands() {
  const commands = useCommands();
  const sources = useAllSources();
  // The note's notebook, as a string, so this runs again only when it changes.
  const notebookId = useSyncExternalStore(
    commands.subscribe,
    () => commands.editor?.notebookId ?? '',
    () => '',
  );
  const registryVersion = useSyncExternalStore(
    plugins.subscribe,
    () => plugins.registryFor(notebookId || null),
    () => plugins.registryFor(null),
  );
  useEffect(() => {
    const source =
      'all' in sources ? (sources.all.find((each) => each.id === notebookId) ?? null) : null;
    if (!source) {
      commands.setExtra([]);
      return;
    }
    const on = registryVersion.on();
    const actions = editorContributions(on).actions;
    const definitions: CommandDefinition[] = actions.map(({ plugin, action }) => ({
      id: actionCommandId(plugin.manifest.id, action.id),
      title: action.title,
      area: 'Plugins',
      keys: action.key ? [comboFromKeymapName(action.key)] : [],
      scope: 'editor',
    }));
    commands.setExtra(definitions);
    const offs = actions.map(({ plugin, action }) => {
      const registered = on.find((each) => each.id === plugin.manifest.id)!;
      const applies = () => {
        const active = commands.editor;
        return (
          !!active &&
          active.notebookId === source.id &&
          actionApplies(active.editor.state, action.scope)
        );
      };
      return commands.register(actionCommandId(plugin.manifest.id, action.id), {
        enabled: applies,
        run: () => {
          const active = commands.editor;
          if (!active || !applies()) return false;
          void runEditorAction(source, registered, action, active.editor);
          return true;
        },
      });
    });
    return () => {
      for (const off of offs) off();
    };
  }, [commands, sources, notebookId, registryVersion]);
  return null;
}
