import { ariaKeyShortcuts, withKeys } from '@penmoss/editor/keys';
import { BrandMark, Icon } from '@penmoss/ui/icons';
import type { KeyboardEvent, RefObject } from 'react';
import { useCommands, useKeys } from '../commands/hooks';
import { onRelay } from '../desktop/bridge';
import { KeepOnTopButton } from '../desktop/KeepOnTopButton';
import { SyncAnnouncer } from '../notes/SyncAnnouncer';
import { linkHandler } from '../router';
import { SidebarUpdateNotice } from '../updates/UpdatesSettings';
import type { UpdateNoticeModel } from '../updates/notice';
import { HistoryNav } from './HistoryNav';
import { PaneResizer } from './PaneResizer';
import { SidebarBody, type SidebarNotebooks, type SidebarPlace } from './SidebarBody';
import { useSidebarLayout } from './sidebar-layout-state';

/** Back, Forward and the main window's pin, where a note's title bar or the tab strip starts. */
export function TitleNav() {
  return (
    <>
      <HistoryNav testIdPrefix="app" />
      <KeepOnTopButton />
    </>
  );
}

/**
 * The main window's sidebar (T36 onwards): its head (Back and Forward, the brand, the pin, the
 * collapse toggle and the drawer's close), its body, its foot (the update notice, Settings and
 * Send Feedback) and its edge, dragged for its width (A1122). On a phone it is the drawer.
 */
export function ShellSidebar({
  sidebar,
  phone,
  rail,
  drawerOpen,
  onDismiss,
  navInTitleBar,
  place,
  notebooks,
  updateNotice,
  width,
  previewWidth,
  commitWidth,
}: {
  readonly sidebar: RefObject<HTMLElement | null>;
  readonly phone: boolean;
  /** The sidebar is the icon rail (T41, A508). */
  readonly rail: boolean;
  readonly drawerOpen: boolean;
  readonly onDismiss: () => void;
  /** Back, Forward and the pin are in the note's title bar instead (PEN-135 item 6). */
  readonly navInTitleBar: boolean;
  readonly place: SidebarPlace;
  readonly notebooks: SidebarNotebooks;
  readonly updateNotice: UpdateNoticeModel | null;
  readonly width: number;
  readonly previewWidth: (rem: number) => void;
  readonly commitWidth: (rem: number) => void;
}) {
  const commands = useCommands();
  const layout = useSidebarLayout();
  const sidebarKeys = useKeys('app.toggleSidebar');
  const settingsKeys = useKeys('app.settings');
  const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    if (event.key !== 'Escape' || !drawerOpen || event.defaultPrevented) return;
    event.preventDefault();
    onDismiss();
  };
  // Send Feedback: after Settings in the bottom row, above it on the rail (finding 18). None in
  // a browser (PEN-20, v1).
  const feedbackShown = !onRelay();
  const feedbackButton = (
    <button
      type="button"
      className="icon-btn"
      data-command="app.sendFeedback"
      data-testid="sidebar-feedback"
      aria-label="Send Feedback"
      data-tip="Send Feedback"
      onClick={() => commands.run('app.sendFeedback', { source: 'button' })}
    >
      <Icon name="feedback" size={18} />
    </button>
  );
  return (
    <aside
      ref={sidebar}
      id="app-sidebar"
      className="sidebar"
      aria-label="Notes"
      inert={phone && !drawerOpen}
      onKeyDown={onKeyDown}
    >
      <div className="sb-head">
        {/* Back and Forward at the start of the window's first row (T51, A943); beside the
            rail, in the note's title bar instead (PEN-135 item 6). */}
        {navInTitleBar ? null : <HistoryNav testIdPrefix="app" />}
        <h1 className="brand">
          <BrandMark />
          <span>Penmoss</span>
        </h1>
        {/* The main window's pin, in the Mac app (T46, A720). */}
        {navInTitleBar ? null : <KeepOnTopButton />}
        <button
          type="button"
          className="icon-btn sb-collapse"
          data-command="app.toggleSidebar"
          aria-label={rail ? 'Expand the Sidebar' : 'Collapse the Sidebar'}
          aria-expanded={!rail}
          aria-controls="app-sidebar"
          aria-keyshortcuts={ariaKeyShortcuts(sidebarKeys) || undefined}
          data-tip={withKeys(rail ? 'Expand the Sidebar' : 'Collapse the Sidebar', sidebarKeys)}
          data-testid="toggle-sidebar"
          onClick={() => commands.run('app.toggleSidebar')}
        >
          <Icon name="panelL" />
        </button>
        <button
          type="button"
          className="icon-btn drawer-close"
          data-ui="dismiss"
          data-event="sidebar.drawer.close"
          aria-label="Close Navigation"
          data-tip="Close Navigation"
          onClick={onDismiss}
        >
          <Icon name="close" />
        </button>
      </div>
      {/* Read out when sync needs attention; the state itself is each section's dot (A933). */}
      <SyncAnnouncer />
      <SidebarBody layout={layout} place={place} notebooks={notebooks} rail={rail} />
      {/* Icons with their names as tooltips (T51, A935); Trash is on the notebook's bar (T52).
          The update notice above them (PEN-135 item 10); on the rail, all at its foot (item 4),
          Settings last, at the very bottom (Ryan's review of #192, finding 18). In the DOM in
          the order shown, so Tab follows it. */}
      <footer className="sb-foot">
        {phone ? null : <SidebarUpdateNotice notice={updateNotice} rail={rail} />}
        {rail && feedbackShown ? feedbackButton : null}
        <a
          className="icon-btn"
          href="/settings"
          data-command="app.settings"
          aria-label="Settings"
          aria-keyshortcuts={ariaKeyShortcuts(settingsKeys) || undefined}
          data-tip={withKeys('Settings', settingsKeys)}
          data-testid="sidebar-settings"
          onClick={linkHandler('/settings')}
        >
          <Icon name="gear" size={18} />
        </a>
        {rail || !feedbackShown ? null : feedbackButton}
      </footer>
      {rail || phone ? null : (
        <PaneResizer
          kind="sidebar"
          label="Sidebar Width"
          width={width}
          edge="end"
          preview={previewWidth}
          commit={commitWidth}
          testId="sidebar-resizer"
        />
      )}
    </aside>
  );
}
