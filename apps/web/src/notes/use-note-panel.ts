/**
 * Side-panel columns state, sizing, layout telemetry, and panel-tab commands for a note
 * (T51, T53 item 9, A985, A1122).
 */
import { useCallback, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { useLayoutPart } from '../analytics';
import { useCommand } from '../commands';
import { usePaneSize } from '../shell';
import type { NotePanelTab } from './NoteActions';
import { useNotePanelInTab } from './panel-in-tab';
import { useDefaultPanelMode, usePaneWidth } from './panel-mode';
import { panelTabPref } from './panel-tabs';

/** A preview's panel stays as Settings says (A1564). */
const ignorePanelMode = () => undefined;

export function useNotePanel({
  id,
  articleRef,
  preview,
}: {
  readonly id: string;
  readonly articleRef: RefObject<HTMLElement | null>;
  readonly preview: boolean;
}) {
  // The panel's width, dragged by its edge (A1122): the pane is wide when both fit.
  const [panelWidth, setPanelWidth] = usePaneSize('panel');
  const pane = usePaneWidth(articleRef, panelWidth);
  const wide = pane.wide;
  // The pane's width as the note opened (measured before the first paint), for the default.
  const [startedWide, setStartedWide] = useState<boolean | null>(null);
  if (pane.measured && startedWide === null) setStartedWide(pane.wide);
  // In a tab (PEN-140, A1500): its own panel and scroll position, seeded from this note's and
  // this device's memory the first time the note shows in it, and written back to both.
  const inTab = useNotePanelInTab(id, startedWide ?? true);
  const [defaultPanel] = useDefaultPanelMode();
  const { tabPage, panelTab, setPanelTab } = inTab;
  const panelMode = preview ? defaultPanel : inTab.panelMode;
  const setPanelMode = preview ? ignorePanelMode : inTab.setPanelMode;
  const showPanel = panelMode === 'open';
  // The window's layout (PEN-174): the shown note's panel; a preview's is not the window's.
  useLayoutPart('panel', preview ? undefined : panelMode);
  /** The open panel lies over the note's text: a narrow pane has no room beside it. */
  const panelOver = showPanel && !wide;
  /**
   * Bumped when a command opened the panel (a key, the palette, a menu, a bar button): the tab it
   * shows then takes focus, so a screen reader names it (T51 review, A936).
   */
  const [tabFocus, setTabFocus] = useState(0);

  /** Opens the panel on `tab`, remembered for this note (open) and this device (the tab). */
  const openTab = (tab: NotePanelTab) => {
    setPanelTab(tab);
    panelTabPref.write(tab);
    if (!showPanel) setPanelMode('open');
  };
  const openTabRef = useRef(openTab);
  useLayoutEffect(() => {
    openTabRef.current = openTab;
  });
  /** Opens the panel on Comments. */
  const showComments = useCallback(() => openTabRef.current('comments'), []);

  /** A tab's icon or command: it opens its tab, or closes the panel while that tab shows. */
  const togglePanel = (tab: NotePanelTab) => {
    if (showPanel && panelTab === tab) {
      setPanelMode('closed');
      return;
    }
    openTab(tab);
    setTabFocus((count) => count + 1);
  };
  /** `note.togglePanel`: the panel opens on the tab shown last, or closes. */
  const flipPanel = () => {
    if (showPanel) setPanelMode('closed');
    else openTab(panelTab);
  };
  const togglePanelRef = useRef(togglePanel);
  const flipPanelRef = useRef(flipPanel);
  useLayoutEffect(() => {
    togglePanelRef.current = togglePanel;
    flipPanelRef.current = flipPanel;
  });

  useCommand('note.togglePanel', () => flipPanelRef.current());
  useCommand('note.backlinks', () => togglePanelRef.current('info'));
  useCommand('note.backlinksPanel', () => togglePanelRef.current('backlinks'));
  useCommand('note.footnotesPanel', () => togglePanelRef.current('footnotes'));
  useCommand('note.comments', () => togglePanelRef.current('comments'));
  useCommand('note.history', () => togglePanelRef.current('history'));
  useCommand('note.localGraph', () => togglePanelRef.current('graph'));

  return {
    tabPage,
    panelTab,
    panelWidth,
    setPanelWidth,
    showPanel,
    shownTab: showPanel ? panelTab : null,
    panelOver,
    tabFocus,
    openTab,
    showComments,
    togglePanel,
    closePanel: () => setPanelMode('closed'),
  };
}
