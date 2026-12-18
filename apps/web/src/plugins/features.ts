/**
 * The app's features that a built-in plugin turns on (PEN-389), in the web app and the Mac app.
 * The app draws each, but only while a plugin naming it is on: a feature of a note in that note's
 * notebook, a feature of the whole app in the Primary Notebook (the Journal notebook, A827).
 */
import { PLUGIN_FEATURES, type PluginFeature } from '@penmoss/core/plugin-features';
import { featuresOn } from '@penmoss/plugins';
import { useCallback, useContext, useSyncExternalStore } from 'react';
import type { Source } from '../sources/registry';
import { SourcesContext, useSource } from '../sources/hooks';
import { plugins } from './service';

/** Whether a plugin naming `feature` is on in the notebook `notebookId` (none: off). */
export function featureOnIn(feature: PluginFeature, notebookId: string | null): boolean {
  if (notebookId === null) return false;
  return featuresOn(plugins.registryFor(notebookId).on()).has(feature);
}

/**
 * Whether `feature` is on where it applies: the Primary Notebook for the app's features; for a
 * note's, `source` when given, else the notebook in scope.
 */
export function useFeatureOn(feature: PluginFeature, source?: Source | null): boolean {
  const scope = useSource();
  const sources = useContext(SourcesContext);
  const journal = useSyncExternalStore(
    sources?.subscribe ?? nothing,
    () => sources?.getState().journal?.id ?? null,
    () => sources?.getState().journal?.id ?? null,
  );
  const id =
    PLUGIN_FEATURES[feature].scope === 'app'
      ? journal
      : ((source === undefined ? scope : source)?.id ?? null);
  const read = useCallback(() => featureOnIn(feature, id), [feature, id]);
  return useSyncExternalStore(plugins.subscribe, read, read);
}

const nothing = () => () => undefined;
