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
import { featureOfCommand } from './feature-commands';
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
    () => onIn(journal) + '|' + onIn(noteNotebook || journal),
    () => '|',
  );
  useEffect(() => {
    const [app = '', note = ''] = on.split('|');
    const isOn = (feature: PluginFeature) =>
      (PLUGIN_FEATURES[feature].scope === 'app' ? app : note).split(',').includes(feature);
    const off: string[] = [];
    for (const definition of commands.all.values()) {
      const feature = featureOfCommand(definition);
      if (feature && !isOn(feature)) off.push(definition.id);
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

const nothing = () => () => undefined;
