/**
 * Sources in React (T50 G3, A862): `SourceScope` puts a source's notes, folders and links in
 * one context, so every view under it (a note, a folder tree, Trash, the graph, history) works in
 * that source alone: what `useNotes`, `useWorkspace` and `useDirectory` give there is the
 * source's own. Nothing crosses between sources (A826).
 */
import { useContext, useMemo, type ReactNode } from 'react';
import type { GitSource } from './git-source';
import { SourceContext, SourcesContext, type SourceScopeValue } from './hooks';
import type { Sources } from './registry';

function scopeOf(source: GitSource): SourceScopeValue {
  return {
    source,
    notes: source.notes,
    workspace: source.workspace,
    directory: source.directory,
  };
}

export function SourcesProvider({ sources, children }: { sources: Sources; children: ReactNode }) {
  return <SourcesContext.Provider value={sources}>{children}</SourcesContext.Provider>;
}

/** A source's services, for everything under it. */
export function SourceScope({ source, children }: { source: GitSource; children: ReactNode }) {
  const value = useMemo(() => scopeOf(source), [source]);
  return <SourceContext.Provider value={value}>{children}</SourceContext.Provider>;
}

/**
 * `source`'s scope, or, without one, the scope around it, in the same tree either way: what is
 * under it is not mounted again when its source comes or goes. (A view mounted again redoes its
 * effects: the Trash toast took focus back from a new note's title, A862.)
 */
export function SourceScopeOr({
  source,
  children,
}: {
  source: GitSource | null;
  children: ReactNode;
}) {
  const outer = useContext(SourceContext);
  const value = useMemo(() => (source ? scopeOf(source) : outer), [source, outer]);
  return <SourceContext.Provider value={value}>{children}</SourceContext.Provider>;
}
