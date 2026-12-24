import { useEffect } from 'react';
import { useCommand, useCommands, type RunContext } from '../commands';
import { useSourcesRegistry } from '../sources';
import { openInMain, openNoteWindow } from '../window';
import { useLayoutState, useTabs, useTabsState } from './hooks';
import { useNarrowWindow } from '../shell';
import { isStacked } from './layout';
import { activeTab, currentEntry, isBareHome, noteIdOfPath, NEW_TAB_PATH } from './state';

/**
 * The tab commands (PEN-140, A1503): New Tab, Close Tab, Reopen Closed Tab, the others, and
 * moving between tabs. In a window with no tabs (a note window), New Tab asks the main window
 * for one, and the rest are not there.
 */
export function TabsCommands() {
  const tabs = useTabs();
  const state = useTabsState();
  const registry = useSourcesRegistry();
  const has = () => tabs !== null;
  const count = state?.tabs.length ?? 0;
  // A bare Home is no tab to close (A1576).
  const active = state && !isBareHome(state) ? activeTab(state) : null;

  const commands = useCommands();
  /**
   * Changes the tab on screen. The keys were in the note this hides: the note now shown takes them,
   * its caret where it was, so typing goes on there and not nowhere.
   */
  const show = (change: (context: RunContext) => void) => (context: RunContext) => {
    const was = tabs?.getState().active;
    const writing = document.activeElement?.closest('.note-scroll') != null;
    change(context);
    const next = tabs && writing ? activeTab(tabs.getState()) : null;
    const id = next && next.id !== was ? noteIdOfPath(currentEntry(next).path) : null;
    if (id !== null) registry.sourceOfNote(id)?.notes.requestBodyFocus(id, 'kept');
  };
  // New Tab asks which note (A1594): a pick opens a new tab, a cancel leaves the tabs as they were.
  // A note window asks the main window, whose picker opens.
  useCommand('tab.new', () => {
    if (!tabs) {
      openInMain(NEW_TAB_PATH);
      return;
    }
    commands.run('app.newTabPicker', { source: 'menu' });
  });
  useEffect(() => {
    if (!tabs) return;
    const asked = () => {
      if (tabs.takeNewTabAsk()) commands.run('app.newTabPicker', { source: 'menu' });
    };
    // A launch at /?tab=new asks before the picker's own command is there: after this render.
    const first = window.setTimeout(asked, 0);
    const stop = tabs.subscribe(asked);
    return () => {
      window.clearTimeout(first);
      stop();
    };
  }, [tabs, commands]);
  // ⌘W leaves a pinned tab open (A1499).
  useCommand(
    'tab.close',
    show(({ source }) => {
      // Nor the tab behind a dialog: what is typed in it stays (A2051). The palette it was chosen
      // in is on its way out.
      const dialog = '[role="dialog"][aria-modal="true"]';
      if (source !== 'palette' && document.querySelector(dialog)) return;
      tabs?.close(undefined, { fromKey: true });
    }),
    () => has() && active !== null && !active.pinned,
  );
  useCommand(
    'tab.reopenClosed',
    show(() =>
      tabs?.reopenClosed((note) => {
        // Not a note in Trash or one no notebook knows (A1501).
        const source = registry.sourceOfNote(note);
        if (!source) return false;
        return source.notes.list().some((entry) => entry.id === note);
      }),
    ),
    () => has() && (state?.closed.length ?? 0) > 0,
  );
  useCommand(
    'tab.closeOthers',
    () => tabs?.closeOthers(),
    () => has() && count > 1,
  );
  useCommand(
    'tab.closeRight',
    () => tabs?.closeRight(),
    () => has() && count > 1,
  );
  useCommand(
    'tab.next',
    show(() => tabs?.cycle(1)),
    () => has() && count > 1,
  );
  useCommand(
    'tab.previous',
    show(() => tabs?.cycle(-1)),
    () => has() && count > 1,
  );
  useCommand(
    'tab.select1',
    show(() => tabs?.selectNth(0)),
    has,
  );
  useCommand(
    'tab.select2',
    show(() => tabs?.selectNth(1)),
    () => has() && count > 1,
  );
  useCommand(
    'tab.select3',
    show(() => tabs?.selectNth(2)),
    () => has() && count > 2,
  );
  useCommand(
    'tab.select4',
    show(() => tabs?.selectNth(3)),
    () => has() && count > 3,
  );
  useCommand(
    'tab.select5',
    show(() => tabs?.selectNth(4)),
    () => has() && count > 4,
  );
  useCommand(
    'tab.select6',
    show(() => tabs?.selectNth(5)),
    () => has() && count > 5,
  );
  useCommand(
    'tab.select7',
    show(() => tabs?.selectNth(6)),
    () => has() && count > 6,
  );
  useCommand(
    'tab.select8',
    show(() => tabs?.selectNth(7)),
    () => has() && count > 7,
  );
  useCommand(
    'tab.selectLast',
    show(() => tabs?.selectLast()),
    has,
  );
  useCommand(
    'tab.pin',
    () => {
      if (active) tabs?.setPinned(active.id, !active.pinned);
    },
    has,
  );
  useCommand(
    'tab.duplicate',
    show(() => tabs?.duplicate()),
    has,
  );
  const note = active ? noteIdOfPath(currentEntry(active).path) : null;
  useCommand(
    'tab.moveToWindow',
    () => {
      if (!tabs || !active || note === null) return;
      const path = currentEntry(active).path;
      openNoteWindow(note, new URLSearchParams(path.split('?')[1] ?? '').get('heading'));
      tabs.close(active.id);
    },
    () => has() && note !== null,
  );
  // The panes (PEN-368): a narrow window shows one pane, so none of them is there.
  const narrow = useNarrowWindow();
  const layout = useLayoutState();
  const panes = layout ? Object.keys(layout.groups).length : 0;
  const wide = () => has() && !narrow;
  useCommand(
    'pane.splitRight',
    () => tabs?.split('row'),
    () => wide() && tabs!.canSplit(),
  );
  useCommand(
    'pane.splitDown',
    () => tabs?.split('column'),
    () => wide() && tabs!.canSplit(),
  );
  useCommand(
    'pane.focusNext',
    () => tabs?.cycleFocus(1),
    () => wide() && panes > 1,
  );
  useCommand(
    'pane.focusPrevious',
    () => tabs?.cycleFocus(-1),
    () => wide() && panes > 1,
  );
  useCommand(
    'pane.moveTab',
    () => tabs?.moveToNextPane(),
    () => wide() && panes > 1 && active !== null,
  );
  useCommand(
    'pane.stack',
    () => {
      if (tabs && layout) tabs.setStacked(!isStacked(layout, layout.focused));
    },
    () => wide() && active !== null,
  );
  useCommand(
    'pane.close',
    () => tabs?.closePane(),
    () => wide() && panes > 1,
  );
  useCommand(
    'tab.all',
    () => {
      // The strip's All Tabs button (always there while a tab is, A1592); else the first tab takes focus.
      // The focused pane's (PEN-368).
      const all =
        document.querySelector<HTMLButtonElement>(
          '.note-pane[data-focused] [data-testid="tab-all"]',
        ) ?? document.querySelector<HTMLButtonElement>('[data-testid="tab-all"]');
      if (all) {
        all.click();
        return;
      }
      const first = '.tab-strip [role="tab"][tabindex="0"]';
      (
        document.querySelector<HTMLElement>(`.note-pane[data-focused] ${first}`) ??
        document.querySelector<HTMLElement>(first)
      )?.focus();
    },
    has,
  );
  return null;
}
