/**
 * The commands of the app's features that a built-in plugin turns on (PEN-389): while the plugin
 * is off, its feature's commands are in no palette, menu or Shortcuts list and no key runs them.
 * A note's feature follows the open note's notebook (the Primary Notebook while none is open), a
 * feature of the whole app the Primary Notebook.
 */
import {
  PLUGIN_FEATURE_NAMES,
  PLUGIN_FEATURES,
  type PluginFeature,
} from '@penmoss/core/plugin-features';
import { useContext, useEffect, useSyncExternalStore } from 'react';
import { useCommands } from '../commands/hooks';
import { SourcesContext } from '../sources/hooks';
import { codeBlockPlugins } from '@penmoss/plugins';
import { codeBlockOfCommand, featureOfCommand } from './feature-commands';
import { featureOnIn } from './features';
import { plugins } from './service';

export function FeatureCommands() {
  const commands = useCommands();
  const sources = useContext(SourcesContext);
  const journal = useSyncExternalStore(
    sources?.subscribe ?? nothing,
    () => sources?.getState().journal?.id ?? '',
    () => '',
  );
  const noteNotebook = useSyncExternalStore(
    commands.subscribe,
    () => commands.editor?.notebookId ?? '',
    () => '',
  );
  // A string of what is on in each place, so this runs again only when it changes.
  const on = useSyncExternalStore(
    plugins.subscribe,
    () =>
      onIn(journal) + '|' + onIn(noteNotebook || journal) + '|' + drawnIn(noteNotebook || journal),
    () => '||',
  );
  // Once the Primary Notebook's settings are read: Dad Jokes stays off where jokes were off.
  useEffect(() => {
    if (!journal) return;
    const workspace = sources?.getState().journal?.workspace;
    if (!workspace) return;
    const check = () => {
      if (workspace.getState().loaded) plugins.keepJokesOff(journal, workspace.settings());
    };
    check();
    return workspace.subscribe(check);
  }, [sources, journal]);
  useEffect(() => {
    const [app = '', note = '', drawn = ''] = on.split('|');
    const isOn = (feature: PluginFeature) =>
      (PLUGIN_FEATURES[feature].scope === 'app' ? app : note).split(',').includes(feature);
    const off: string[] = [];
    for (const definition of commands.all.values()) {
      const feature = featureOfCommand(definition);
      if (feature && !isOn(feature)) off.push(definition.id);
      const language = codeBlockOfCommand(definition.id);
      if (language && !drawn.split(',').includes(language)) off.push(definition.id);
    }
    commands.setOff(off);
  }, [commands, on]);
  return null;
}

function onIn(notebookId: string): string {
  return PLUGIN_FEATURE_NAMES.filter((feature) => featureOnIn(feature, notebookId || null)).join(
    ',',
  );
}

/** The code block languages the plugins on in the notebook draw, such as `mermaid`. */
function drawnIn(notebookId: string): string {
  return [...codeBlockPlugins(plugins.registryFor(notebookId || null).on()).keys()].join(',');
}

const nothing = () => () => undefined;
