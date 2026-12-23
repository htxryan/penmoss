import { Icon } from '@penmoss/ui/icons';
import type { ComponentProps } from 'react';
import { NoteRoute } from '../notes';
import { linkHandler, useLocation, type Route } from '../router';
import { openOverlay } from '../commands';
import { lazyPart, PartBoundary } from '../parts';
import { NoteSourceScope, SourceScopeOr, useSourcesRegistry, useSourcesState } from '../sources';
import { type ShowTag, TagsPage } from '../tags';
import { PropertiesPage } from '../properties';
import { TasksPage } from '../tasks';
import { TrashView } from '../trash';
import { AppBar } from './AppBar';
import { CommandButton } from './CommandButton';
import { Home } from './Home';
import { TitleNav } from './ShellSidebar';
import { TitleBarLead } from './title-lead';

// The graph (T17) loads with d3-force on first use, never with the shell.
const GraphPage = lazyPart(() => import('../graph/GraphPage').then((m) => m.GraphPage), {
  what: 'the Graph',
  loading: (
    <p className="graph-loading" role="status">
      <span className="spinner" aria-hidden="true" />
      Loading the graph…
    </p>
  ),
});

/** The routes the notes shell shows beside its sidebar. */
export type ShellRoute = Exclude<Route, { name: 'settings' | 'capture' | 'window' }>;

/** The page beside the sidebar. One that can't be drawn says so in its place, never the window's. */
export function ShellPage(props: ComponentProps<typeof RoutePage>) {
  const { route, pageKey } = props;
  return (
    <PartBoundary resetKey={`${pageKey}:${route.name}:${route.name === 'note' ? route.id : ''}`}>
      <RoutePage {...props} />
    </PartBoundary>
  );
}

/**
 * What the notes shell shows beside its sidebar, by route: the open note (one view per tab and
 * page, PEN-140), the graph, a notebook's Trash, Tags, Home, or Nothing Here.
 */
function RoutePage({
  route,
  params,
  fragment: pathFragment = null,
  phone,
  pageKey,
  titleNav,
}: {
  readonly route: ShellRoute;
  readonly params: URLSearchParams;
  /** The `#fragment` of a pane's path (a link to a heading); else the window's own. */
  readonly fragment?: string | null;
  readonly phone: boolean;
  /** The active tab and its page: two tabs on one note keep their own place. */
  readonly pageKey: string;
  /** Back, Forward and the pin start the note's title bar (beside the rail, with no tab strip). */
  readonly titleNav: boolean;
}) {
  const sourcesRegistry = useSourcesRegistry();
  const sourcesState = useSourcesState();
  const location = useLocation();
  const fragment = pathFragment ?? (location.hash ? location.hash.slice(1) : null);
  const rawTask = params.get('task');
  const parsedTask = rawTask !== null && /^\d+$/.test(rawTask) ? Number(rawTask) : null;
  const graphNote = route.name === 'graph' ? params.get('note') : null;
  if (route.name === 'note') {
    return (
      <NoteSourceScope key={`${pageKey}:${route.id}`} id={route.id}>
        <TitleBarLead.Provider value={titleNav ? <TitleNav /> : null}>
          <NoteRoute
            id={route.id}
            heading={params.get('heading')}
            task={parsedTask}
            fragment={fragment}
          />
        </TitleBarLead.Provider>
      </NoteSourceScope>
    );
  }
  if (route.name === 'graph') {
    return (
      <SourceScopeOr
        source={
          sourcesRegistry.gitSource(params.get('source') ?? '') ??
          (graphNote ? sourcesRegistry.sourceOfNote(graphNote) : null)
        }
      >
        <AppBar title="Graph" />
        <GraphPage note={graphNote} local={params.get('local') === '1'} />
      </SourceScopeOr>
    );
  }
  if (route.name === 'trash') {
    // Each notebook has its own Trash (A862): `/trash?source=<id>`, the Journal notebook's without one.
    const trashSource = sourcesRegistry.gitSource(params.get('source') ?? '');
    return (
      <SourceScopeOr source={trashSource}>
        <AppBar title={`Trash · ${(trashSource ?? sourcesState.journal).name}`} />
        <TrashView />
      </SourceScopeOr>
    );
  }
  if (route.name === 'tags') {
    // A tag's name on the Tags page (PEN-68): its notes in Search, starting on its notebook when
    // there are several (finding 9 of Ryan's review of #192).
    const showTag: ShowTag = (sourceId, chosen) =>
      openOverlay({
        kind: 'search',
        tag: { tag: chosen, notebookId: sourcesState.all.length > 1 ? sourceId : null },
      });
    return (
      <>
        <AppBar title="Tags" />
        <TagsPage onShowTag={showTag} />
      </>
    );
  }
  if (route.name === 'properties') {
    return (
      <>
        <AppBar title="Properties" />
        <PropertiesPage />
      </>
    );
  }
  if (route.name === 'tasks') {
    return (
      <>
        <AppBar title="Tasks" />
        <TasksPage />
      </>
    );
  }
  if (route.name === 'not-found') {
    return (
      <>
        <AppBar title="Penmoss" brand />
        <div className="empty-state">
          <span className="empty-icon" aria-hidden="true">
            <Icon name="file" size={28} />
          </span>
          <h2>Nothing Here</h2>
          <p>
            This address is not a note.{' '}
            <a href="/" data-command="app.home" onClick={linkHandler('/')}>
              Back to Your Notes
            </a>
          </p>
        </div>
      </>
    );
  }
  return (
    <>
      <AppBar title="Penmoss" brand />
      <Home />
      {phone ? (
        <CommandButton
          command="note.new"
          className="fab"
          label="New Note"
          icon="plus"
          iconSize={24}
        />
      ) : null}
    </>
  );
}
