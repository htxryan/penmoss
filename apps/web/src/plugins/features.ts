/**
 * The app's features that a built-in plugin turns on (PEN-389), in the web app and the Mac app.
 * The app draws each, but only while a plugin naming it is on: a feature of a note in that note's
 * notebook, a feature of the whole app in the Primary Notebook (the Journal notebook, A827).
 */
import {
  PLUGIN_FEATURE_NAMES,
  PLUGIN_FEATURES,
  type PluginFeature,
} from '@penmoss/core/plugin-features';
import { featuresOn } from '@penmoss/plugins';
import { useCallback, useContext, useSyncExternalStore } from 'react';
import type { Source, SourcesState } from '../sources/registry';
import { SourcesContext, useSource } from '../sources/hooks';
import { sectionAvailable } from '../pages/settings-sections';
import { plugins } from './service';

/**
 * Whether a plugin naming `feature` is on in the notebook `notebookId` (none: off). A build with
 * no Settings → Plugins, which can't turn one on (a browser at a relay), has every feature.
 */
export function featureOnIn(feature: PluginFeature, notebookId: string | null): boolean {
  if (!sectionAvailable('plugins')) return true;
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

/**
 * Whether `feature` is on anywhere it may apply: in the Primary Notebook for the app's features,
 * in any open notebook for a note's. For what serves every notebook at once, such as Settings →
 * Symbols, whose list every notebook's notes use.
 */
function featureOnAnywhere(
  feature: PluginFeature,
  journal: string | null,
  notebooks: readonly string[],
): boolean {
  if (PLUGIN_FEATURES[feature].scope === 'app') return featureOnIn(feature, journal);
  return notebooks.some((id) => featureOnIn(feature, id));
}

/** `featureOnAnywhere` for every feature, following plugins and notebooks as they change. */
export function useFeaturesAnywhere(): (feature: PluginFeature) => boolean {
  const sources = useContext(SourcesContext);
  const key = useSyncExternalStore(
    sources?.subscribe ?? nothing,
    () => sourcesKey(sources),
    () => sourcesKey(sources),
  );
  const on = useSyncExternalStore(
    plugins.subscribe,
    () => onAnywhere(key),
    () => onAnywhere(key),
  );
  return useCallback((feature: PluginFeature) => on.split(',').includes(feature), [on]);
}

/** The Primary Notebook's id and every open notebook's, as one string. */
function sourcesKey(sources: { getState(): SourcesState } | null): string {
  const state = sources?.getState();
  if (!state) return '';
  const all = 'all' in state ? state.all.map((each) => each.id) : [];
  return [state.journal?.id ?? '', ...all].join(' ');
}

function onAnywhere(key: string): string {
  const [journal = '', ...notebooks] = key.split(' ');
  return PLUGIN_FEATURE_NAMES.filter((feature) =>
    featureOnAnywhere(feature, journal || null, notebooks.filter(Boolean)),
  ).join(',');
}
