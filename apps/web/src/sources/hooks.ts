/**
 * The sources in React (T50 G3, A862): one `SourceContext` holding the source and its services
 * (notes, workspace, directory) instead of four nested contexts, plus the hooks that read them.
 * The providers are in `context.tsx`.
 */
import type { GitNotebookInfo } from '@penmoss/host-api';
import { createContext, useCallback, useContext, useMemo, useSyncExternalStore } from 'react';
import type { NoteDirectory, Notes } from '../notes';
import type { Workspace } from '../workspace';
import type { GitSyncStatus } from './engine-host';
import type { GitSource } from './git-source';
import { isOpen, type OpenSourcesState, type Sources, type SourcesState } from './registry';

export interface SourceScopeValue {
  readonly source: GitSource | null;
  readonly notes: Notes | null;
  readonly workspace: Workspace | null;
  readonly directory: NoteDirectory | null;
}

export const SourcesContext = createContext<Sources | null>(null);
export const SourceContext = createContext<SourceScopeValue | null>(null);

/** The window's sources (`main.tsx` provides them around everything it renders). */
export function useSourcesRegistry(): Sources {
  const sources = useContext(SourcesContext);
  if (!sources) throw new Error('useSourcesRegistry outside SourcesProvider');
  return sources;
}

/**
 * The sources' state as it is, a notebook or not (the first run and Settings → Notebooks,
 * which list what there is).
 */
export function useAllSources(): SourcesState {
  const sources = useSourcesRegistry();
  return useSyncExternalStore(sources.subscribe, sources.getState, sources.getState);
}

/**
 * The sources' state with a notebook open, re-rendering when it changes. `FirstRunGate` mounts
 * the app only then (A1030), so the views under it never see a window without one.
 */
export function useSourcesState(): OpenSourcesState {
  const state = useAllSources();
  if (!isOpen(state)) throw new Error('useSourcesState with no notebook open (A1030)');
  return state;
}

/**
 * The app's own settings (the Journal notebook's, A827): the theme, the sidebar, the note bar and
 * the rest, whichever notebook the view in context is in.
 */
export function useAppWorkspace(): Workspace {
  return useSourcesState().journal.workspace;
}

/**
 * The app's own settings (A827) and their workspace, re-rendering when they change here or by
 * sync. `loaded` once this device's copy is read: until then the values are only defaults, so a
 * control that changes one would flip back.
 */
export function useAppSettings(): {
  readonly workspace: Workspace;
  readonly settings: Record<string, unknown>;
  readonly loaded: boolean;
} {
  const workspace = useAppWorkspace();
  const { loaded } = useSyncExternalStore(
    workspace.subscribe,
    workspace.getState,
    workspace.getState,
  );
  return { workspace, settings: workspace.settings(), loaded };
}

/** The source of the view in context (null outside any scope: `main.tsx` puts the app in one). */
export function useSource(): GitSource | null {
  return useContext(SourceContext)?.source ?? null;
}

/**
 * The source a note is in, kept current as the sources' lists load and change (A820); null
 * while it can't be told yet.
 */
export function useNoteSource(noteId: string): GitSource | null {
  const sources = useSourcesRegistry();
  const { all } = useAllSources();
  const subscribe = useMemo(
    () => (listener: () => void) => {
      const offs = all.map((source) => source.notes.subscribe(listener));
      return () => {
        for (const off of offs) off();
      };
    },
    [all],
  );
  const read = () => sources.sourceOfNote(noteId);
  return useSyncExternalStore(subscribe, read, read);
}

/** A git notebook's sync status, as it changes. */
export function useGitStatus(source: GitSource): GitSyncStatus {
  return useSyncExternalStore(
    source.feed.subscribe,
    () => source.feed.status,
    () => source.feed.status,
  );
}

/**
 * A git notebook's sync status as the app shows it (Ryan's R2-7, `shownStatus`): once a sync
 * stopped, Sync Stopped through its retries until one lands or gets further. The sidebar's
 * notebook row and anything else that shows the state use this; `useGitStatus` is the status as
 * it is (Settings → Notebooks' details, what waits for a sync).
 */
export function useShownGitStatus(source: GitSource): GitSyncStatus {
  return useSyncExternalStore(
    source.feed.subscribe,
    () => source.feed.shown,
    () => source.feed.shown,
  );
}

/** A git notebook's facts (name, repository, settings), as they change. */
export function useGitInfo(source: GitSource): GitNotebookInfo {
  return useSyncExternalStore(
    (listener) => source.onInfo(listener),
    () => source.info,
    () => source.info,
  );
}

/** Tracks whether any open git notebook is currently starting or syncing (PEN-351). */
export function useAnySyncing(): boolean {
  const { all } = useAllSources();
  const subscribe = useCallback(
    (onChange: () => void) => {
      const offs = all.map((source) => source.feed.subscribe(onChange));
      return () => offs.forEach((off) => off());
    },
    [all],
  );
  const snapshot = useCallback(
    () =>
      all.some((source) => {
        const phase = source.feed.status.phase;
        return phase === 'starting' || phase === 'syncing';
      }),
    [all],
  );
  return useSyncExternalStore(subscribe, snapshot, () => false);
}
