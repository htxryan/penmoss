/**
 * Plugins' editor commands (Plugin API 2, PEN-364, PEN-361, PEN-410): while a plugin is on, its
 * editor actions, code-block inserts, and plugin-block inserts are commands in the palette,
 * the Mac's Format menu, and Settings → Keyboard Shortcuts. They come and go as plugins are
 * turned on and off, and follow the open note's notebook (or the Primary Notebook while none is
 * open, so Keyboard Shortcuts lists them).
 */
import { actionApplies } from '@penmoss/editor';
import { insertCodeBlockByLanguage, insertPluginBlockById } from '@penmoss/editor/commands';
import { comboFromKeymapName } from '@penmoss/editor/keys';
import {
  actionCommandId,
  blockTypes,
  codeBlockPlugins,
  editorContributions,
} from '@penmoss/plugins';
import { useContext, useEffect, useSyncExternalStore } from 'react';
import { type CommandDefinition, useCommands } from '../../commands';
import { SourcesContext, useAllSources } from '../../sources';
import { runEditorAction } from './plugin-services';
import { plugins } from './service';

const nothing = () => () => undefined;

export function PluginActionCommands() {
  const commands = useCommands();
  const sources = useAllSources();
  const sourcesContext = useContext(SourcesContext);
  const journalId = useSyncExternalStore(
    sourcesContext?.subscribe ?? nothing,
    () => sourcesContext?.getState().journal?.id ?? '',
    () => '',
  );
  // The note's notebook, as a string, so this runs again only when it changes.
  const noteNotebookId = useSyncExternalStore(
    commands.subscribe,
    () => commands.editor?.notebookId ?? '',
    () => '',
  );
  const notebookId = noteNotebookId || journalId;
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
    const codeBlocks = [...codeBlockPlugins(on).values()].filter(
      (
        entry,
      ): entry is typeof entry & {
        readonly block: typeof entry.block & {
          readonly insert: NonNullable<typeof entry.block.insert>;
        };
      } => entry.block.insert !== undefined,
    );
    const blocks = blockTypes(registryVersion);

    const definitions: CommandDefinition[] = [
      ...actions.map(({ plugin, action }): CommandDefinition => ({
        id: actionCommandId(plugin.manifest.id, action.id),
        title: action.title,
        area: 'Plugins',
        keys: action.key ? [comboFromKeymapName(action.key)] : [],
        scope: 'editor',
      })),
      ...codeBlocks.map(({ plugin, block }): CommandDefinition => ({
        id: block.insert.command ?? `plugin.${plugin.manifest.id}.insert.${block.language}`,
        title: `Insert: ${block.insert.title}`,
        area: 'Insert',
        keys: [],
        scope: 'editor',
      })),
      ...blocks.map((type): CommandDefinition => ({
        id: type.insert.command ?? `plugin.${type.plugin.id}.insert.${type.block.id}`,
        title: `Insert: ${type.insert.title}`,
        area: 'Insert',
        keys: [],
        scope: 'editor',
      })),
    ];
    commands.setExtra(definitions);

    const offs: Array<() => void> = [];
    for (const { plugin, action } of actions) {
      const registered = on.find((each) => each.id === plugin.manifest.id)!;
      const applies = () => {
        const active = commands.editor;
        return (
          !!active &&
          active.notebookId === source.id &&
          actionApplies(active.editor.state, action.scope)
        );
      };
      offs.push(
        commands.register(actionCommandId(plugin.manifest.id, action.id), {
          enabled: applies,
          run: () => {
            const active = commands.editor;
            if (!active || !applies()) return false;
            void runEditorAction(source, registered, action, active.editor);
            return true;
          },
        }),
      );
    }
    for (const { plugin, block } of codeBlocks) {
      const id = block.insert.command ?? `plugin.${plugin.manifest.id}.insert.${block.language}`;
      const applies = () => {
        const active = commands.editor;
        return !!active && active.notebookId === source.id;
      };
      offs.push(
        commands.register(id, {
          enabled: applies,
          run: () => {
            const active = commands.editor;
            if (!active || active.notebookId !== source.id) return false;
            return insertCodeBlockByLanguage(active.editor, block.language);
          },
        }),
      );
    }
    for (const type of blocks) {
      const id = type.insert.command ?? `plugin.${type.plugin.id}.insert.${type.block.id}`;
      const applies = () => {
        const active = commands.editor;
        return !!active && active.notebookId === source.id;
      };
      offs.push(
        commands.register(id, {
          enabled: applies,
          run: (context) => {
            const active = commands.editor;
            if (!active || active.notebookId !== source.id) return false;
            return insertPluginBlockById(
              {
                editor: active.editor,
                images: active.images,
                files: active.files,
                source: context.source,
              },
              type.id,
            );
          },
        }),
      );
    }
    return () => {
      for (const off of offs) off();
    };
  }, [commands, sources, notebookId, registryVersion]);
  return null;
}
