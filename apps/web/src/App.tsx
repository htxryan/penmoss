import { DesktopIntegration } from './desktop/DesktopIntegration';
import { CommandOverlays, CommandsProvider } from './commands/CommandsRoot';
import { FullWidthCommand, useFullWidth } from './notes/width';
import { SettingsPage } from './pages/SettingsPage';
import { NotesShell } from './shell/NotesShell';
import { parseRoute, useLocation, type RouteLocation } from './router';
import { HistoryCommands } from './shell/HistoryNav';
import { HomepageCommands, OnLaunch } from './shell/OnLaunch';
import { TooltipLayer } from './shell/Tooltip';
import { LinkPreviewLayer } from './notes/link-preview/LinkPreviewLayer';
import { NoteSourceScope, NoteSourceScopeOr } from './sources/NoteSourceScope';
import { ToastStack } from './toasts/ToastStack';
import { NoteWindow } from './window/NoteWindow';
import { useLayoutState, useTabsState } from './tabs/hooks';
import { groupCount } from './tabs/layout';
import { TabsCommands } from './tabs/TabsCommands';
import { TabsWatcher } from './tabs/TabsWatcher';
import { Workspaces } from './tabs/WorkspacesDialog';
import { useScreenTracking } from './analytics/screen';
import { useLayoutPart } from './analytics/layout';
import { useThemeState } from './theme/hooks';
import { shownTabCount } from './tabs/state';

/** The app's routes; `location` is injectable for tests (otherwise the History API drives it). */
export function App({ location }: { location?: RouteLocation | undefined }) {
  const current = useLocation();
  const { pathname, search } = location ?? current;
  const route = parseRoute(pathname);
  const params = new URLSearchParams(search);
  // The kind of screen on show, by name (PEN-137).
  useScreenTracking(route);

  const overlaysNote = route.name === 'note' || route.name === 'window' ? route.id : null;
  const page =
    route.name === 'settings' ? (
      <SettingsPage section={route.section} item={route.item} />
    ) : route.name === 'window' ? (
      // A note in a window of its own (T45, A710): no sidebar; in its source (A862).
      <NoteSourceScope id={route.id}>
        <NoteWindow id={route.id} heading={params.get('heading')} />
      </NoteSourceScope>
    ) : (
      <NotesShell route={route} params={params} />
    );
  return (
    <CommandsProvider>
      <DesktopIntegration />
      {/* Back and Forward in the main window (T51, A943); a note window has its own (T45). */}
      {route.name === 'window' ? null : <HistoryCommands />}
      {/* The main window's tabs (PEN-140): their commands, and in step with the notebooks. */}
      <TabsCommands />
      {route.name === 'window' ? null : <TabsWatcher />}
      {/* Saved workspaces (PEN-374): the main window's panes and tabs under a name. */}
      {route.name === 'window' ? null : <Workspaces />}
      <FullWidthCommand />
      <LayoutTracking noteWindow={route.name === 'window'} />
      {/* What a launch opens (PEN-372): On Launch's choice; Last Session by default. */}
      {route.name === 'window' ? null : <OnLaunch home={route.name === 'home'} />}
      <HomepageCommands noteId={overlaysNote} main={route.name !== 'window'} />
      {page}
      {/* The palette, the switcher and Move work in the open note's source (A826). */}
      <NoteSourceScopeOr noteId={overlaysNote}>
        <CommandOverlays currentNoteId={overlaysNote} />
      </NoteSourceScopeOr>
      {/* Every toast in this window, at its bottom centre (PEN-63); a note window has its own. */}
      <ToastStack />
      <TooltipLayer />
      {/* Resting on a link shows its note (PEN-369), in either window. */}
      <LinkPreviewLayer />
    </CommandsProvider>
  );
}

/**
 * The window's own parts of its `app layout` (PEN-174): which window, Full Width, the theme's
 * mode and how many tabs are open. The sidebar is the notes shell's, the panel the note view's.
 */
function LayoutTracking({ noteWindow }: { noteWindow: boolean }) {
  const [fullWidth] = useFullWidth();
  const { mode } = useThemeState();
  const tabsState = useTabsState();
  useLayoutPart('window', noteWindow ? 'note' : 'main');
  useLayoutPart('fullWidth', fullWidth);
  useLayoutPart('themeMode', mode);
  useLayoutPart('tabs', tabsState && !noteWindow ? shownTabCount(tabsState) : undefined);
  // The panes (PEN-368): how many, and how many stack their tabs.
  const layout = useLayoutState();
  useLayoutPart('panes', layout && !noteWindow ? groupCount(layout) : undefined);
  useLayoutPart('stacked', layout && !noteWindow ? layout.stacked.length : undefined);
  return null;
}
