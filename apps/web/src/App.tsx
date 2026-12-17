import { useEffect, useRef } from 'react';
import { DesktopIntegration } from './desktop/DesktopIntegration';
import { CommandOverlays, CommandsProvider } from './commands/CommandsRoot';
import { lastOpenedNote, openedNotes } from './notes/recent';
import { FullWidthCommand, useFullWidth } from './notes/width';
import { SettingsPage } from './pages/SettingsPage';
import { NotesShell } from './shell/NotesShell';
import { navigate, notePath, parseRoute, useLocation, type RouteLocation } from './router';
import { HistoryCommands } from './shell/HistoryNav';
import { TooltipLayer } from './shell/Tooltip';
import { useEveryOpenNoteList } from './sources/lists';
import { NoteSourceScope, NoteSourceScopeOr } from './sources/NoteSourceScope';
import { ToastStack } from './toasts/ToastStack';
import { NoteWindow } from './window/NoteWindow';
import { mainTabs } from './tabs/controller';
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
      <ResumeLastNote home={route.name === 'home'} />
      {page}
      {/* The palette, the switcher and Move work in the open note's source (A826). */}
      <NoteSourceScopeOr noteId={overlaysNote}>
        <CommandOverlays currentNoteId={overlaysNote} />
      </NoteSourceScopeOr>
      {/* Every toast in this window, at its bottom centre (PEN-63); a note window has its own. */}
      <ToastStack />
      <TooltipLayer />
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

/**
 * The app opens where it was (it runs only in the Mac app, A1030): launched, or its window
 * reopened, on the home page, it goes to the note this device opened last, once the list has
 * loaded. Only at that start, so "Close the note" still reaches home. Every notebook's notes, as
 * the last one may be in any (T62 item 10). A component of its own, so a change to any note's
 * entry renders only this, never the app (A1788).
 */
function ResumeLastNote({ home }: { readonly home: boolean }) {
  const list = useEveryOpenNoteList();
  // Tabs saved at the last launch open instead (PEN-140, A1496).
  const resumed = useRef(!home || mainTabs()?.restored === true);
  useEffect(() => {
    if (resumed.current) return;
    if (!home) {
      resumed.current = true;
      return;
    }
    if (list.length === 0) return;
    resumed.current = true;
    const last = lastOpenedNote(list, openedNotes.read());
    if (last) navigate(notePath(last), { replace: true });
  }, [list, home]);
  return null;
}
