/**
 * The graph's filters and colour groups (PEN-379), kept on this device for each notebook (plan
 * decision 11, as A1626 keeps each device's look), and the notes their searches find.
 */
import {
  DEFAULT_GRAPH_SETTINGS,
  graphSettingsOf,
  type GraphSettings,
} from '@penmoss/ui/graph/model';
import { useEffect, useMemo, useState } from 'react';
import { NO_FILTERS } from '../search/service';
import { useSharedSearch } from '../search/shared';
import { devicePref, useDevicePref, type DevicePref } from '../shell/device-pref';

/** The most notes one search gives the graph. */
const MAX_MATCHES = 20_000;

/** How long typing in a search waits before the graph asks again. */
const SEARCH_DELAY_MS = 250;

const prefs = new Map<string, DevicePref<GraphSettings>>();

/** The graph's settings for the notebook `sourceId` on this device. */
function graphSettingsPref(sourceId: string): DevicePref<GraphSettings> {
  let pref = prefs.get(sourceId);
  if (!pref) {
    pref = devicePref(`penmoss.graph.${sourceId}`, {
      parse: (stored) => {
        if (stored === null) return DEFAULT_GRAPH_SETTINGS;
        try {
          return graphSettingsOf(JSON.parse(stored));
        } catch {
          return DEFAULT_GRAPH_SETTINGS;
        }
      },
      serialise: (value) =>
        JSON.stringify(value) === JSON.stringify(DEFAULT_GRAPH_SETTINGS)
          ? null
          : JSON.stringify(value),
      crossWindow: true,
    });
    prefs.set(sourceId, pref);
  }
  return pref;
}

export function useGraphSettings(
  sourceId: string,
): readonly [GraphSettings, (value: GraphSettings) => void] {
  return useDevicePref(useMemo(() => graphSettingsPref(sourceId), [sourceId]));
}

export interface GraphMatches {
  readonly filter: ReadonlySet<string> | null;
  readonly colours: readonly (ReadonlySet<string> | null)[];
}

/**
 * The notes the Filter field's and each colour group's searches find in the notebook, asked
 * again as the searches or the notes (`version`) change.
 */
export function useGraphMatches(
  settings: GraphSettings,
  sourceId: string,
  version: unknown,
): GraphMatches {
  const search = useSharedSearch();
  const queries = useMemo(
    () => [settings.query, ...settings.colourGroups.map((group) => group.query)],
    [settings],
  );
  const key = JSON.stringify(queries);
  // Each search's notes by its words: a group moved or removed keeps the answers of the others.
  const [found, setFound] = useState<ReadonlyMap<string, ReadonlySet<string>>>(new Map());
  useEffect(() => {
    if (!search) return;
    let current = true;
    search.invalidate();
    const timer = setTimeout(() => {
      const asked = [...new Set(queries.filter((query) => query.trim()))];
      void Promise.all(
        asked.map(async (query) => {
          try {
            const outcome = await search.search({
              input: query,
              mode: 'full-text',
              filters: { ...NO_FILTERS, notebookId: sourceId },
              limit: MAX_MATCHES,
              submitted: true,
            });
            return new Set(outcome.hits.map((hit) => hit.id));
          } catch (error) {
            console.warn('[graph] could not search', error);
            return null;
          }
        }),
      ).then((sets) => {
        if (!current) return;
        const next = new Map<string, ReadonlySet<string>>();
        asked.forEach((query, index) => {
          const set = sets[index];
          if (set) next.set(query, set);
        });
        setFound(next);
      });
    }, SEARCH_DELAY_MS);
    return () => {
      current = false;
      clearTimeout(timer);
    };
    // `key` stands for the queries.
  }, [search, key, sourceId, version]);
  return useMemo(() => {
    const of = (query: string) => (query.trim() ? (found.get(query) ?? null) : null);
    return { filter: of(queries[0]!), colours: queries.slice(1).map(of) };
  }, [found, queries]);
}
