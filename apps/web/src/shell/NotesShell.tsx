import { useRef, type CSSProperties } from 'react';
import { useLayoutPart } from '../analytics/layout';
import { useCommand } from '../commands/hooks';
import { graphPath } from '../graph/path';
import { JournalCommands } from '../journal/PeriodNav';
import { navigate } from '../router';
import { JournalScope } from '../sources/JournalScope';
import { TabStripEnd, useLayoutState, useTabs, useTabsState } from '../tabs/hooks';
import { groupCount } from '../tabs/layout';
import { PaneLayout } from '../tabs/PaneLayout';
import { TabsSheetHost } from '../tabs/TabsSheet';
import { UpdateNotice } from '../updates/UpdatesSettings';
import { useUpdateNotice } from '../updates/notice';
import { RecoveredNotice } from '../workspace/RecoveredNotice';
import { DrawerContext } from './drawer';
import { useNarrowWindow } from './media';
import { usePaneSize } from './pane-widths';
import { useRenderedWidth } from './rendered-width';
import { useOnRevealNote } from './reveal-notebooks';
import { ShellPage, type ShellRoute } from './ShellPage';
import { ShellSidebar, TitleNav } from './ShellSidebar';
import { useSidebarCollapsed } from './sidebar';
import { useActiveNotebook } from './use-active-notebook';
import { screenKey, useDrawer } from './use-drawer';
import { useNewNote } from './use-new-note';

/**
 * Sidebar with the note list, and the open note (or a home screen). On a
 * phone (T36, A181) the sidebar is a drawer behind the app bar's menu button:
 * a modal panel that closes on Escape, on the scrim, and when the screen
 * changes, giving focus back to the menu button when dismissed.
 */
export function NotesShell({ route, params }: { route: ShellRoute; params: URLSearchParams }) {
  const phone = useNarrowWindow();
  // The sidebar as an icon rail (T41, A508); a phone has its drawer instead.
  const [sidebarCollapsed, setSidebarCollapsed] = useSidebarCollapsed();
  const rail = sidebarCollapsed && !phone;
  // Its width, dragged by its edge (A1122); a phone's drawer keeps its own.
  const [sidebarWidth, setSidebarWidth] = usePaneSize('sidebar');
  const appRoot = useRef<HTMLDivElement>(null);
  const sidebar = useRef<HTMLElement>(null);
  useCommand(
    'app.toggleSidebar',
    () => {
      // Collapsing hides the tree, the calendar and the tags: focus in them would be lost, so it
      // moves to the toggle, where the same key brings them back (T41 review). So does focus on
      // what moves (Back, Forward and the pin go to a note's title bar) or changes shape (the
      // update notice becomes an icon) on the rail (PEN-135).
      const focused = document.activeElement;
      const hidden = focused?.closest(
        '.sb-list, .sb-foot .sb-update, .sb-head .history-nav, .sb-head .keep-on-top',
      );
      if (!sidebarCollapsed && hidden && sidebar.current?.contains(hidden)) {
        sidebar.current.querySelector<HTMLElement>('[data-testid="toggle-sidebar"]')?.focus();
      }
      setSidebarCollapsed(!sidebarCollapsed);
    },
    () => !phone,
  );
  const noteId = route.name === 'note' ? route.id : null;
  const notebooks = useActiveNotebook(noteId);
  useNewNote(notebooks.active, notebooks.targetFolder);

  const drawer = useDrawer(phone, screenKey(route, params), sidebar);
  // The sidebar in the window's layout (PEN-174): shown with its width, the rail, or a closed drawer.
  const sidebarShown = phone ? drawer.open : !rail;
  useLayoutPart('sidebar', sidebarShown ? 'shown' : rail ? 'rail' : 'hidden');
  useLayoutPart('sidebarWidth', useRenderedWidth(sidebar, sidebarShown));
  // No panel while no note is in the shell; Settings in its place keeps the last one (PEN-174).
  useLayoutPart('panel', 'none', 'base');

  // The open note, for the graph command: the graph opens around it (T17).
  const openNote = noteId ?? (route.name === 'graph' ? params.get('note') : null);
  useCommand('app.graph', () => navigate(graphPath(openNote)));

  // The main window's tabs (PEN-140, layout A): the strip is the note pane's first row, and the
  // open note's buttons sit at its right end (A1505); at 700 px and narrower the app bar's
  // Tabs button stands in for it (A1502).
  const tabs = useTabs();
  const tabsState = useTabsState();
  const strip = tabs !== null && !phone;
  const pageKey = tabsState
    ? `${tabsState.active}:${tabsState.tabs.find((tab) => tab.id === tabsState.active)?.index ?? 0}`
    : '';
  const layout = useLayoutState();
  // Reveal in Sidebar: the sidebar shows (expanded from the rail, the drawer opened).
  useOnRevealNote(() => {
    if (phone) drawer.show();
    else if (sidebarCollapsed) setSidebarCollapsed(false);
  });
  // The update notice: in the sidebar's bottom panel or on the rail, a toast where the sidebar
  // is a drawer (PEN-135 item 10).
  const updateNotice = useUpdateNotice();
  // Beside the rail, a note's title bar starts with Back, Forward and the pin (PEN-135 item 6);
  // Home, Trash and the graph have no title bar of their own, so the rail keeps them there.
  const navInTitleBar = rail && (route.name === 'note' || strip);
  return (
    <DrawerContext.Provider value={drawer.control}>
      <div
        ref={appRoot}
        className="notes-app"
        data-testid="app-root"
        data-drawer={drawer.open ? 'open' : undefined}
        data-sidebar={rail ? 'collapsed' : undefined}
        style={{ '--pm-sidebar-width': `${sidebarWidth}rem` } as CSSProperties}
      >
        <JournalScope>
          <JournalCommands />
        </JournalScope>
        <RecoveredNotice />
        {phone ? <UpdateNotice notice={updateNotice} /> : null}
        <ShellSidebar
          sidebar={sidebar}
          phone={phone}
          rail={rail}
          drawerOpen={drawer.open}
          onDismiss={drawer.dismiss}
          navInTitleBar={navInTitleBar}
          place={{
            activeId: noteId,
            openNote,
            graphOpen: route.name === 'graph',
            tagsOpen: route.name === 'tags',
            propertiesOpen: route.name === 'properties',
            tasksOpen: route.name === 'tasks',
          }}
          notebooks={notebooks}
          updateNotice={updateNotice}
          width={sidebarWidth}
          previewWidth={(rem) =>
            appRoot.current?.style.setProperty('--pm-sidebar-width', `${rem}rem`)
          }
          commitWidth={setSidebarWidth}
        />
        {drawer.open ? (
          <div className="drawer-scrim" aria-hidden="true" onClick={drawer.dismiss} />
        ) : null}
        {/* The narrow window's tabs (PEN-140, AC13), from the app bar's Tabs button. */}
        {phone && tabs ? <TabsSheetHost /> : null}
        <main
          className="note-main"
          inert={drawer.open}
          tabIndex={-1}
          data-panes={strip && layout ? groupCount(layout) : undefined}
        >
          {strip ? (
            // The panes (PEN-368), each with its strip; one pane is today's note pane.
            <PaneLayout phone={false} lead={navInTitleBar ? <TitleNav /> : null} />
          ) : (
            <div className="tab-panel" id="tab-panel">
              <TabStripEnd.Provider value={null}>
                <ShellPage
                  route={route}
                  params={params}
                  phone={phone}
                  pageKey={pageKey}
                  titleNav={navInTitleBar}
                />
              </TabStripEnd.Provider>
            </div>
          )}
        </main>
      </div>
    </DrawerContext.Provider>
  );
}
