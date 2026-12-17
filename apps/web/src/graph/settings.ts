/**
 * The graph's filters and colour groups (PEN-379), the notebook's own (`graph.view`; Ryan chose
 * "sync per notebook"), so every Mac and phone shows its graph alike, and the notes their
 * searches find.
 */
import { GRAPH_VIEW_MAX_CHARS, GRAPH_VIEW_SETTING } from '@penmoss/core/settings';
import {
  DEFAULT_GRAPH_SETTINGS,
  graphSettingsOf,
  type GraphSettings,
} from '@penmoss/ui/graph/model';
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { NO_FILTERS } from '../search/service';
import { useSharedSearch } from '../search/shared';
import type { Source } from '../sources/registry';

/** The most notes one search gives the graph. */
const MAX_MATCHES = 20_000;

/** How long typing in a search waits before the graph asks again. */
const SEARCH_DELAY_MS = 250;

/** How long a change waits before the notebook keeps it: typing writes once it pauses. */
const WRITE_DELAY_MS = 600;

/** The graph's settings kept in a notebook's settings: its view, or the default. */
export function graphViewOf(settings: Readonly<Record<string, unknown>>): GraphSettings {
  const stored = settings[GRAPH_VIEW_SETTING];
  if (typeof stored !== 'string') return DEFAULT_GRAPH_SETTINGS;
  try {
    return graphSettingsOf(JSON.parse(stored));
  } catch {
    return DEFAULT_GRAPH_SETTINGS;
  }
}

/**
 * The text a notebook keeps for `view`: undefined for the default, which keeps nothing, and null
 * for one too long to keep, which leaves what the notebook holds.
 */
export function graphViewText(view: GraphSettings): string | undefined | null {
  const text = JSON.stringify(graphSettingsOf(view));
  if (text === JSON.stringify(DEFAULT_GRAPH_SETTINGS)) return undefined;
  return text.length <= GRAPH_VIEW_MAX_CHARS ? text : null;
}

const nothing = () => () => undefined;
const none = () => undefined;

/**
 * The graph's settings for `source`'s notebook, as every device of it sees them, and a setter. A
 * change shows at once and is kept a moment later, so typing in a search writes once.
 */
export function useGraphSettings(
  source: Source | null,
): readonly [GraphSettings, (value: GraphSettings) => void] {
  const workspace = source?.workspace ?? null;
  const stored = useSyncExternalStore(
    workspace?.subscribe ?? nothing,
    () => workspace?.settings()[GRAPH_VIEW_SETTING],
    none,
  );
  const kept = useMemo(() => graphViewOf({ [GRAPH_VIEW_SETTING]: stored }), [stored]);
  // The change not kept yet, shown over the kept one until the notebook holds it.
  const [pending, setPending] = useState<{ workspace: unknown; view: GraphSettings } | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const write = useRef<(() => void) | null>(null);
  useEffect(
    () => () => {
      // Leaving the graph (or the notebook) keeps what was typed.
      if (timer.current) clearTimeout(timer.current);
      write.current?.();
      write.current = null;
    },
    [workspace],
  );
  const set = useCallback(
    (view: GraphSettings) => {
      if (!workspace) return;
      setPending({ workspace, view });
      if (timer.current) clearTimeout(timer.current);
      write.current = () => {
        const text = graphViewText(view);
        if (text !== null && workspace.settings()[GRAPH_VIEW_SETTING] !== text) {
          workspace.setSetting(GRAPH_VIEW_SETTING, text);
        }
        setPending((now) => (now?.view === view ? null : now));
      };
      timer.current = setTimeout(() => {
        timer.current = null;
        write.current?.();
        write.current = null;
      }, WRITE_DELAY_MS);
    },
    [workspace],
  );
  const shown = pending && pending.workspace === workspace ? pending.view : kept;
  return [shown, set] as const;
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
